# Earth Engine without labeller sign-in: set up a service account

You need this if your labellers should see Earth Engine imagery without ever meeting a Google sign-in popup, and you have already set up the [Google Sheet backend](google-sheet-backend.md).

## Why this is needed

A browser cannot safely hold an Earth Engine private key. The Earth Engine JavaScript library refuses to accept one in a page. So the key sits on the server side, inside your Apps Script. The script uses it to make a token that lasts one hour and hands that token to the page. The key itself never reaches a browser.

Labellers therefore need no Google account and no Earth Engine access.

## What you will end up with

- A dedicated Google Cloud project that contains nothing else.
- A service account in that project with exactly two roles.
- The key stored in your Apps Script's Script Properties and nowhere else.
- `earth_engine.auth` set to `service` or `auto` in `app/plotcall.yaml`.
- Two passing self-tests.

## Before you start

University and agency Workspace accounts often block creation of service-account keys (the organisation policy is called `iam.disableServiceAccountKeyCreation`). If step 6 refuses, use a personal Google account for this project, or ask IT to lift the rule for it.

You are about to open Google Cloud Console. It is a large site. You only need the three pages named below.

## Steps

1. **Create a dedicated project.** In Google Cloud Console click the project picker at the top of the page and choose **New project**. Name it for example `plotcall-labelling`. Put nothing else in it.

   Why: the role in step 5 lets anyone who holds the token create and delete Earth Engine assets in this project. If the project is empty, there is nothing to damage.
2. **Register the project for Earth Engine.** Go to `https://code.earthengine.google.com/register`. Choose the noncommercial option if it applies to you (it is free). Select the new project.
3. **Enable the Earth Engine API.** In the Cloud Console search bar, search for "Earth Engine API", open it, and click **Enable**.
4. **Create the service account.** Go to **IAM & Admin → Service Accounts**. Click **Create service account**. Name it for example `plotcall-browser`. You can skip the optional steps. Click **Done**.
5. **Grant two roles.** Go to **IAM & Admin → IAM**. Click **Grant access**. Paste the service account's email address (it looks like `plotcall-browser@your-project.iam.gserviceaccount.com`). Add both roles:

   - `Earth Engine Resource Writer` (`roles/earthengine.writer`)
   - `Service Usage Consumer` (`roles/serviceusage.serviceUsageConsumer`)

   Save. The Viewer role (`roles/earthengine.viewer`) is not enough. It lets the test pass but every map tile is then refused.
6. **Create the key.** Go to **IAM & Admin → Service Accounts**, click your account, open the **Keys** tab, then **Add key → Create new key**, choose **JSON**, and click **Create**. A file downloads. This is the only copy Google will ever give you.
7. **Paste it into the script.** Open your Sheet, then **Extensions → Apps Script**. Click **Project Settings** (the gear icon on the left). Under **Script Properties** click **Add script property**.

   - Property: `EE_SERVICE_ACCOUNT_KEY`
   - Value: the whole contents of the JSON file. Open the file in a text editor, select all, copy, and paste.

   Optional: add `EE_PROJECT` with your project id. If you leave it out, the project id inside the key is used. Click **Save script properties**.
8. **Delete the downloaded file.** Remove the JSON from your Downloads folder and empty the bin or trash.
9. **Switch it on.** In `app/plotcall.yaml` set:

   ```yaml
   earth_engine:
     auth: service    # service account only, never a sign-in popup
     # or auto: service account if present, sign-in button otherwise
   ```

10. **Publish a new version of the script** so it picks up the properties: **Deploy → Manage deployments → pencil → Version: New version → Deploy**. (Script Properties apply at once, but do this if you also changed code.)

## Run both self-tests

1. In the Apps Script editor, open the function drop-down at the top of the editor and choose `eeTokenSelfTest`. Click **Run**.
2. Open the **Execution log** at the bottom. It should report success.
3. Do the same for `eeMapsSelfTest`.

Run both. They test different permissions. The first passes with the wrong role. The second fails if the map permission is missing.

## Rotating the key

Rotate yearly, and also whenever someone who could read the Script Properties leaves the project.

1. Create a new JSON key (step 6).
2. Paste it over `EE_SERVICE_ACCOUNT_KEY` in Script Properties (step 7).
3. Run both self-tests.
4. In Cloud Console, on the service account's **Keys** tab, delete the old key.
5. Delete the downloaded file.

## What to avoid

- **Do not use a project that holds other data.** The Writer role lets anyone with the app create and delete assets in that project.
- **Do not grant only the Viewer role.** It lacks the map permission, so tiles fail while the self-test passes.
- **Do not put the key in `plotcall.yaml`, `config.js`, `Code.gs`, the repository, a GitHub issue, an email, a chat or a screenshot.** Each is readable by people and bots you do not control.
- **Do not leave the downloaded JSON on your computer.** Anyone with your laptop then has the key.
- **Do not share the Sheet widely.** Everyone who can edit it can open the Apps Script and read the key.
- **Do not rely on deleting a leaked key from git history.** Scrapers copy public repositories within minutes. See [What is secret and what is not](secrets-and-public-values.md).
- **Advanced option:** instead of the Writer role, an administrator can make a custom role holding only `earthengine.computations.create`, `earthengine.maps.create` and `serviceusage.services.use`.

## Check it worked

1. Open `<sheetUrl>?action=ping` in a browser. `ee_service_account` should now read `true`.
2. Open the app in a private browser window where you are not signed in to Google. Imagery should load with no popup.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| Self-test passes, map tiles refused, 403 mentioning `maps.create` | Viewer role, or Writer role missing | Add `Earth Engine Resource Writer` |
| 403 mentioning `serviceusage` | Service Usage Consumer role missing | Add `roles/serviceusage.serviceUsageConsumer` |
| "Earth Engine API has not been used" | API not enabled in this project | Step 3 |
| Project not registered error | Registration skipped | Step 2 with the same project |
| Cannot create key, policy error | Admin blocks key creation | Use a personal account or ask IT |
| `ee_service_account` is `false` | Property name misspelt, or key pasted incompletely | Check the name exactly, paste the whole file |
| Sign-in popup still appears | `earth_engine.auth` is `oauth`, or `auto` with no working key | Set `service` and re-check ping |
| Works for you only after a hard refresh | Browser cached old config | Hard-refresh (Ctrl+Shift+R) |

Back to the [README](../../README.md) · [All guides](README.md)
