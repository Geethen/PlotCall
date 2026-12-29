# Set up the Google Sheet backend

You need this if you want several people to label points at once and have every answer collected in one Google Sheet. Without a backend, PlotCall keeps labels in each person's browser and they export by hand.

## What you will end up with

- A Google Sheet with two tabs, `labels` (one row per answer) and `activity` (a log). The script creates them.
- A small Apps Script web app, attached to that Sheet, that saves and returns labels.
- A web address ending in `/exec`, and a token, both pasted into `app/plotcall.yaml`.
- A Sheet that only a few people can open.

## Before you start: which Google account?

Use a personal Gmail account if you can. University and agency Google Workspace accounts often have two limits set by the administrator:

- Web apps can only be shared "within your organisation". Labellers outside the organisation then cannot submit anything.
- Service-account keys cannot be created. You need this for [Earth Engine without labeller sign-in](gee-service-account.md).

Check the "Who has access" choice at step 6 before you invest time. If "Anyone" is missing, create the Sheet under a personal account, or ask your IT team to allow it. Make sure the account will outlive your own time on the project (see below).

## Steps

1. Go to Google Sheets and create a blank spreadsheet. Name it after the campaign, for example `PlotCall labels 2026`.
2. Open **Extensions → Apps Script**. A code editor opens in a new tab.
3. Delete everything in the editor. Open `app/apps_script/Code.gs` from this repository, copy all of it, and paste it in.
4. Make a token. This is a random string that stops strangers writing junk rows. In R:

   ```r
   paste(sample(c(letters, 0:9), 24, TRUE), collapse = "")
   ```

   Near the top of the pasted code, find the line `var SUBMIT_TOKEN = '';` and put your string between the quotes: `var SUBMIT_TOKEN = 'k3v9…';`. Do this in the editor only. The copy in git stays blank. Click the save icon.
5. Click **Deploy** (top right), then **New deployment**. Next to "Select type" click the gear and choose **Web app**.
6. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
7. Google asks you to authorise access. Pick your account. You will see "Google hasn't verified this app". Click **Advanced**, then **Go to (project name) (unsafe)**, then allow.

   This is expected. The script is your own and Google has never reviewed it. Because you pasted the code yourself, you know what it does. Never do this for a script someone sent you that you have not read. It runs with your permissions and could read your Drive.
8. Copy the **Web app URL**. It ends in `/exec` and looks like `https://script.google.com/macros/s/AKfy…/exec`.
9. In `app/plotcall.yaml`, set:

   ```yaml
   backend:
     sheet_url: https://script.google.com/macros/s/AKfy…/exec
     submit_token: your-24-character-string
   ```

   The token must be identical to `SUBMIT_TOKEN` in the editor.
10. Make sure `campaign` in `app/plotcall.yaml` matches the `--campaign` you used when you built your batches. One tab per campaign is recommended for large studies.

## Who gets access to the Sheet (keep it to a few people)

Labellers need no access to the Sheet at all. The script runs as you ("Execute as: Me"), so it writes on their behalf. Do not share the Sheet with them.

Share it only with the one to three people who analyse or adjudicate.

1. Click **Share** (top right of the Sheet).
2. Add each person as **Viewer**. Make only the owner and one backup owner **Editor**.
3. Never use "Anyone with the link can edit". Prefer "Restricted".
4. Protect the structure. In the `labels` tab choose **Data → Protect sheets and ranges**, protect the whole sheet, and restrict editing to yourself. Do the same for the header row on any other tab you add.
5. Ask analysts to download or copy the data instead of editing in place. Or read it from R or Python without opening the Sheet:

   ```bash
   uv run plotcall rounds --url "https://script.google.com/macros/s/AKfy…/exec?token=YOUR_TOKEN" --campaign example
   ```

   Keep `?token=…` on the address when you set a token: every action except `ping` refuses a request without it.

6. Choose an owner account the project will still control after a student or postdoc leaves. Use a shared lab account, or transfer ownership before you go. If the owner's account is deleted, the Sheet and the script are deleted with it.

Editors of the Sheet can also open and change the Apps Script, and read its Script Properties. If you have added an Earth Engine key there, an editor can read it. That is the main reason to keep editors few.

## Keeping the same address when you change the code

Changing the code does nothing until you publish a new version. Choosing **New deployment** again creates a new `/exec` address and breaks every link you gave out.

To keep the address:

1. Click **Deploy → Manage deployments**.
2. Click the pencil icon next to your web app.
3. Under **Version** choose **New version**.
4. Click **Deploy**.

## What to avoid

- **Do not reorder, rename, delete or insert columns in the `labels` tab by hand.** The script writes columns by position from a fixed list. A moved column puts answers under the wrong heading. New columns are added on the right by the script itself.
- **Do not rename header cells.** The script ignores the header text and writes by position, so a renamed header only misleads whoever reads the Sheet. It does not move the data.
- **Do not share the Sheet with labellers, or with "Anyone with the link".** They do not need it, and every extra editor can read your Script Properties.
- **Do not treat `SUBMIT_TOKEN` as a password.** It is in the page's settings, so every visitor to the page has it. It only discourages spam.
- **Do not treat the collected labels as private.** Anyone with the `/exec` address and the token, which the page contains, may be able to read them back. Do not collect anything this way that needs real access control.
- **Do not click through the "unverified" warning for code you did not write or read.** That code could act on your Google account.
- **Do not choose "New deployment" to update.** It changes the `/exec` address.
- **Do not reuse an expert id for a different person.** Ids are part of each row's key. Names can change.
- **Do not let one Sheet grow without limit.** A spreadsheet holds 10 million cells in total. Use one Sheet per large campaign.

## Check it worked

Paste this into a browser, with your own address:

```
https://script.google.com/macros/s/AKfy…/exec?action=ping
```

You should see a short block of JSON containing `token_required` and `ee_service_account`. `token_required` should be `true` if you set a token. `ee_service_account` stays `false` until you finish the Earth Engine guide. Then open the app, label one point, and look for a new row in the `labels` tab. Check that the `activity` tab has an entry.

## Something went wrong

| Symptom | Cause | Fix |
| --- | --- | --- |
| "Anyone" is not offered under "Who has access" | Your organisation's admin has blocked it | Use a personal Google account, or ask IT to allow it |
| Ping shows a Google sign-in page | Access is not set to "Anyone", or you opened the editor URL | Redeploy with "Anyone". Use the `/exec` address |
| Ping works but saving fails | Token in `plotcall.yaml` differs from `SUBMIT_TOKEN`, or extra spaces | Make them identical. Redeploy a new version if you changed the script |
| You changed the code and nothing changed | No new version deployed | **Deploy → Manage deployments → pencil → New version → Deploy** |
| Every labeller lost the connection after an update | You used "New deployment", so the address changed | Put the new address in `plotcall.yaml` and republish, or use the old deployment |
| Answers sit under the wrong heading | A column was moved by hand | Restore from **File → Version history**, then protect the sheet |
| Two rows for the same point | Different `expert_id` values | Expected for two readers. Check `experts` in `plotcall.yaml` |

Back to the [README](../../README.md) · [All guides](README.md)
