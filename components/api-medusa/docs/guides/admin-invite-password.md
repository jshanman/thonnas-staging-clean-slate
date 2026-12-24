# Medusa admin invite password (`API_MEDUSA_ADMIN_INVITE_PASSWORD`)

The password for the first Medusa Admin user. Optional: skip it and create the admin yourself with `npx medusa user -e <email> -p <password>` (the email must include a TLD; `admin@local` is rejected by the login form).

## Steps

1. Choose a strong password you do not use anywhere else (a password manager helps).
2. Store it (stored by your project's active secret manager):

```
thonnas config set-secret API_MEDUSA_ADMIN_INVITE_PASSWORD --env development
```

3. Create the admin user with the same password as described in `docs/after-install.md`. Never put the password in `.env` or commit it.

## Which trigger and environment it serves

Used when the first admin is created for the environment. Use a different password per environment.

## Check it

There is no check: the password is chosen by you, and nothing outside Medusa can validate it.

