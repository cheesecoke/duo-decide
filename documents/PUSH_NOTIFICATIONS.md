# Push notifications (server side)

iOS push through Expo's push service. Scope and decisions: duo-docs
`ideation/2026-12-05-ios-push-notifications-scope.md`.

## How it fits together

```
decisions INSERT / UPDATE ──trigger──▶ notify_push() ──▶ push_http_post() ──pg_net──▶ send-push-notification ──▶ Expo ──▶ APNs
pg_cron */15 ──▶ send_deadline_reminders() ──┘                    (URL + secret from Vault)      │
pg_cron */15 ──▶ push_check_receipts() ──────────────────────────────────────────────────────────┘ (receipts → drop dead tokens)
```

| piece                                    | where                                       |
| ---------------------------------------- | ------------------------------------------- |
| device tokens, `register_push_token()`   | migration 029                               |
| `profiles.notification_preferences`      | migration 030 (all on by default)           |
| Expo tickets awaiting a receipt          | migration 031 (`push_tickets`)              |
| new decision / round / completed         | migration 032 (triggers on `decisions`)     |
| deadline reminder + receipt sweep (cron) | migration 033                               |
| the sender                               | `supabase/functions/send-push-notification` |
| copy, preference rule, Expo parsing      | `supabase/functions/_shared/push.ts`        |

Who hears what (rules in `documents/ROUND_LOGIC.md`):

| event                  | recipients                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new_decision`         | the partner (couple member who did not create it)                                                                                                                        |
| `round_progressed`     | round 2: both. Round 3: the partner only                                                                                                                                 |
| `decision_completed`   | both, with the winning option                                                                                                                                            |
| `deadline_approaching` | whoever has not voted in the current round (never the creator in vote mode or round 3); once per deadline, only for decisions made more than a day before their deadline |

Recipients are only ever real members of the decision's couple: the couple row
names them and their own profile's `couple_id` agrees (`in_couple()`, 032).
`decisions.partner_id` / `creator_id` are never trusted on their own, and 032
narrows the couples INSERT policy to `user1_id = auth.uid() AND user2_id IS NULL`.

A person gets a push only if their preference for that event is not `false`
and they have a registered device. Drafts never notify.

## Secrets

| name                  | where                          | value                                                                   |
| --------------------- | ------------------------------ | ----------------------------------------------------------------------- |
| `PUSH_WEBHOOK_SECRET` | edge function secret           | a random string, e.g. `openssl rand -hex 32`                            |
| `push_webhook_secret` | Vault                          | the same string                                                         |
| `push_function_url`   | Vault                          | `https://<project-ref>.supabase.co/functions/v1/send-push-notification` |
| `EXPO_ACCESS_TOKEN`   | edge function secret, optional | only if "Enhanced push security" is turned on in the Expo project       |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to the function by
Supabase. Hosted Supabase does not allow `ALTER DATABASE … SET`, which is why
the database reads the URL and secret from Vault.

## Runbook (live project, in this order)

Until step 4 everything is a quiet no-op, so steps 1–3 can go out ahead of the
app build.

1. **Migrations.** Run `029_push_tokens.sql`, `030_notification_preferences.sql`,
   `031_push_tickets.sql`, `032_notification_triggers.sql` and
   `033_deadline_reminders.sql`, in that order, in the SQL editor (the way
   028 went in). Each is safe to run twice. 032 enables `pg_net` and 033 enables `pg_cron` if they
   are not on. If either prints a WARNING, enable it under Database →
   Extensions and run that migration again.
2. **Function secret.**
   ```sh
   SECRET=$(openssl rand -hex 32); echo "$SECRET"   # keep it for step 4
   supabase secrets set PUSH_WEBHOOK_SECRET="$SECRET" --project-ref <project-ref>
   ```
3. **Deploy the function** (no JWT check: the database calls it with the secret,
   not a user token; `supabase/config.toml` says the same).
   ```sh
   supabase functions deploy send-push-notification --no-verify-jwt --project-ref <project-ref>
   ```
4. **Vault**, in the SQL editor:
   ```sql
   select vault.create_secret(
     'https://<project-ref>.supabase.co/functions/v1/send-push-notification',
     'push_function_url', 'send-push-notification endpoint');
   select vault.create_secret('<the secret from step 2>',
     'push_webhook_secret', 'x-push-secret for send-push-notification');
   ```
5. **Check.**
   ```sql
   select extname from pg_extension where extname in ('pg_net', 'pg_cron');      -- both
   select jobname, schedule, active from cron.job where jobname like 'duo-%';      -- two jobs
   select name from vault.decrypted_secrets where name like 'push_%';             -- two names
   select public.push_configured();                                               -- true
   -- couples: INSERT should be the single 032 policy; anything else predates the migrations
   select policyname, cmd, qual, with_check from pg_policies where tablename = 'couples';
   -- profiles: no UPDATE policy with qual = true (030 drops it)
   select policyname, cmd, qual, with_check from pg_policies where tablename = 'profiles';
   ```
   ```sh
   # 401 without the secret, 200 with it:
   curl -i -X POST https://<project-ref>.supabase.co/functions/v1/send-push-notification \
     -H 'content-type: application/json' -d '{"action":"check_receipts"}'
   curl -i -X POST https://<project-ref>.supabase.co/functions/v1/send-push-notification \
     -H "x-push-secret: $SECRET" -H 'content-type: application/json' -d '{"action":"check_receipts"}'
   ```
   After a real event, the database's side of the call:
   ```sql
   select id, status_code, content, created from net._http_response order by created desc limit 5;
   ```
   and the function's side in Dashboard → Edge Functions → send-push-notification → Logs.

### Rotating the secret

```sh
supabase secrets set PUSH_WEBHOOK_SECRET=<new> --project-ref <project-ref>
```

```sql
select vault.update_secret((select id from vault.secrets where name = 'push_webhook_secret'), '<new>');
```

### Turning it off

`select vault.update_secret((select id from vault.secrets where name = 'push_function_url'), '');`
stops every push at the database (an empty URL is "not configured"). Unschedule
the cron jobs with `select cron.unschedule('duo-deadline-reminders');` and
`select cron.unschedule('duo-push-receipts');`.

## Tests

- `npm run test:sql`: `supabase/tests/push-tokens.test.mjs` (029–031: RLS,
  `register_push_token`, defaults and opt-out) and
  `supabase/tests/push-notifications.test.mjs` (032–033: who hears each event,
  drafts, failures never rolling back a write, the pg_net/Vault call, the
  deadline rules, cron scheduling). `push_http_post()` is stubbed to record
  payloads; pg_net, Vault and pg_cron have stand-ins.
- `npm test`: `supabase/functions/_shared/__tests__/push.test.ts` (copy,
  preference rule, request parsing, Expo batching, tickets and receipts).
