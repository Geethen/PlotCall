# What is secret and what is not

You need this if you are about to commit `app/plotcall.yaml` to git, or you are not sure what "secret" means for a repository, or you think you may have leaked a key.

## What you will end up with

- One test you can apply to any value.
- A table of every value PlotCall uses and where it may live.
- Git guards that stop a private key being committed.
- A step list for the day a key leaks.

## The rule

Ask one question about any value: **does every browser that opens the app already have it?**

- If yes, it is public. Committing it reveals nothing that was private.
- If no, it is secret. It never goes into git and never into the page.

In git terms, a "secret" is anything that gives someone power they should not have. Once pushed to GitHub, it is copied by automated scrapers within minutes. Making the repository private later does not take it back.

## Every value

| Value | Where it lives | Public or secret | Why |
| --- | --- | --- | --- |
| `backend.sheet_url` | `app/plotcall.yaml` | Public | The page downloads it. The script behind it can only save and return labels |
| `backend.submit_token` | `app/plotcall.yaml` and `SUBMIT_TOKEN` in the Apps Script editor | Public | It ships in the page. It only discourages spam |
| `earth_engine.project` | `app/plotcall.yaml` | Public | A project name. It grants nothing |
| `earth_engine.client_id` | `app/plotcall.yaml` | Public | Made to be shared by everyone who signs in |
| Expert names and ids | `app/plotcall.yaml` | Public | Shown in the app. Do not use anything private as an id |
| `project.campaign` | `app/plotcall.yaml` | Public | A label |
| Earth Engine service-account JSON key | Apps Script **Project Settings → Script Properties**, as `EE_SERVICE_ACCOUNT_KEY` | **Secret** | It lets the holder act as that account. No browser needs it |
| `EE_PROJECT` | Script Properties | Public in effect | Just a project name |
| Any other private key or password | A password manager, or the service that needs it | **Secret** | Same reason as the key |

Optionally the repository setting `LABEL_APP_CONFIG_JS` (a GitHub Actions secret) replaces `app/config.js` at deploy time. It lets you keep the backend address out of the repository's history. The value is still delivered to every visitor of the live site. It tidies the repository. It does not hide anything from users.

## Point locations are sensitive even though they are not secrets

Batch files under `app/batches/` are downloaded by the browser, so anyone with the site address can read them. A published batch with the coordinates of a nest, a rare plant or a poaching-prone species is a data-protection and conservation problem. It is not a "secret" in the git sense, but you must treat it as confidential. Keep such points out of a public site. See [Publish the app](publish-github-pages.md).

## Turn on the git guards

The repository has a pre-commit hook that refuses a commit containing a private key. Turn it on once per clone:

```bash
git config core.hooksPath .githooks
```

The test workflow (`.github/workflows/tests.yml`) also fails if a private key has been committed. GitHub's own push protection and secret scanning may flag a key too. Treat any such alert as real.

## Ignore key files

This repository's `.gitignore` already has these lines, so key files are never offered to `git add`. Copy them into any other project that sits next to a key:

```
*service-account*.json
*-key.json
credentials.json
.Renviron
```

If you use R: never write a key or token into an `.Rprofile` or `.Renviron` that sits inside a repository. Keep them in your home directory, outside any project.

## If a key leaks

Act in this order. Do not wait to see whether anyone noticed.

1. Open Google Cloud Console, **IAM & Admin → Service Accounts**, click the account, open **Keys**.
2. Disable the leaked key, then delete it. This is the step that matters. A token already minted from the old key keeps working for up to an hour, so expect that much delay before the leak is fully closed.
3. Create a new JSON key (**Add key → Create new key → JSON**).
4. Paste the new key into Apps Script **Project Settings → Script Properties**, replacing `EE_SERVICE_ACCOUNT_KEY`.
5. Run `eeTokenSelfTest` and `eeMapsSelfTest` in the Apps Script editor.
6. Delete the downloaded JSON file and empty the bin or trash.
7. Remove the file from the repository. Note that this does not make the old key safe. Only step 2 does.
8. Check the Cloud project for assets or activity you do not recognise.

See [Earth Engine without labeller sign-in](gee-service-account.md) for the full set-up.

## What to avoid

- **Do not paste a key into `plotcall.yaml`, `config.js`, `Code.gs` or any file in the repository.** Everything in the repository, and in the page, is readable by anyone.
- **Do not treat `submitToken` as a password.** It is in the page.
- **Do not rely on deleting the file from git history.** Copies are taken within minutes.
- **Do not send a key by email, chat or shared Drive, or in a screenshot or GitHub issue.** Those are copied and indexed.
- **Do not put real sensitive coordinates in a batch for a public site.** Anyone can download them.
- **Do not skip the hook because it is "only a draft".** The mistake happens on ordinary days.

## Check it worked

1. Run `git config core.hooksPath` in the repository. It should print `.githooks`.
2. Run `git status` after copying a test file called `test-key.json` into the folder. It should not appear as untracked.
3. Open `app/plotcall.yaml` and `app/config.js` and search for `BEGIN PRIVATE KEY`. It must not be in either.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| Commit refused, mentions a private key | The hook caught a key | Unstage the file. Move the key out of the repository. If it was ever pushed, treat it as leaked |
| CI "tests" job fails on a private key | A key was pushed | Follow "If a key leaks" |
| Hook does nothing | `core.hooksPath` not set in this clone | Run the command above |
| GitHub emails a secret-scanning alert | A key or token was pushed | Follow "If a key leaks" |
| Key file still shows in `git status` | Pattern missing from `.gitignore`, or file already tracked | Add the pattern. If tracked, run `git rm --cached <file>` and treat the key as leaked |

Back to the [README](../../README.md) · [All guides](README.md)
