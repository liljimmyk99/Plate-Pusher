# Creating the first admin

There is no sign-up. The first admin is created on the server with the API's `user` command; after that, admins can also add accounts and reset passwords in the app, under Admin → Users. The password is prompted for twice without echo, or read from the first line of standard input when piped; it is never taken from a flag, so it stays out of the shell history and process list. Minimum 12 characters.

## With Docker Compose

```bash
docker compose exec api /api user add --username <you> --role admin
```

Optional flags: `--name "<display name>"`, and `--must-change` to make the person choose their own password at first sign-in (use it when creating an account for someone else).

Then open the app and sign in.

## Other account commands

```bash
docker compose exec api /api user add --username <name> --role member --must-change
docker compose exec api /api user set-password --username <name> --must-change
docker compose exec api /api user revoke --username <name>
```

- `set-password` replaces the password and signs that person out on every device.
- `revoke` signs them out everywhere without changing the password.
- A piped password (for scripts): `printf '%s\n' "$PASSWORD" | docker compose exec -T api /api user add --username <name>`.

Without Docker, run the same commands with `go run ./cmd/api user …` from `backend/`, with `DB_PATH` pointing at the database file.
