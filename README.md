# Twenty CRM - LinkedIn Capture Extension

A Chrome and Firefox extension to capture LinkedIn profiles and companies directly into your [Twenty CRM](https://twenty.com).

---

## 📥 Download & Install

### Chrome

1. **[⬇️ Download Latest Release](../../releases/latest)**
2. Download the `twenty-crm-linkedin-extension-*-chrome.zip` file
3. **Unzip** the file - you should see `manifest.json` and other files directly inside
4. Open Chrome → `chrome://extensions`
5. Enable **Developer mode** (toggle top right)
6. Click **Load unpacked** → select the **unzipped folder** (the one containing `manifest.json`)
7. In Twenty, go to **Settings → Developers** and create an API key
8. Click the extension icon, enter your Twenty CRM URL and paste the API key, then click **Save**

### Firefox

1. **[⬇️ Download Latest Release](../../releases/latest)**
2. Download the `twenty-crm-linkedin-extension-*-firefox.zip` file (no need to unzip)
3. Open Firefox → `about:debugging#/runtime/this-firefox`
4. Click **Load Temporary Add-on** → select the zip (or `manifest.json` in an unzipped build)
5. Create an API key in Twenty (**Settings → Developers**), then enter your Twenty URL and key in the extension popup

Firefox removes temporary add-ons when it restarts. To keep it installed, sign it on [addons.mozilla.org](https://addons.mozilla.org/developers/) as an **unlisted** add-on (no public listing or review queue): upload the Firefox zip and, when asked, the `*-sources.zip`. Then install the signed `.xpi` it gives you.

> **Note**: The extension authenticates with an API key, not your browser login. Twenty 2.x keeps its login session in an httpOnly cookie that extensions cannot use. Anyone using this browser profile can use the key, so give it a role with only the access the extension needs (read and write People and Companies, upload files).
>
> **Tip**: After unzipping, verify the folder contains `manifest.json` at the root level, not inside a subfolder.

---

## ✨ Features

| Feature                    | Description                                                |
| -------------------------- | ---------------------------------------------------------- |
| 🔗 **LinkedIn Capture**    | One-click capture of LinkedIn profiles to your CRM         |
| ➕ **Inline Button**       | "Add to Twenty" next to LinkedIn's "More" button          |
| 🏢 **Company Matching**    | Links contacts to your existing companies by LinkedIn page, website, name, acronym or `aka` |
| 🔄 **Update Existing**     | Fills a matched record's empty fields (LinkedIn, company, job title, photo) |
| 📸 **Photo Upload**        | Uploads LinkedIn profile photos directly to Twenty storage |
| 🔍 **Duplicate Detection** | Checks if contact/company exists by LinkedIn URL or name, ignoring credentials such as ", AICP" |
| 🌍 **Multi-language**      | Extracts company names in EN, FR, DE, ES headlines         |

---

## 🚀 Usage

### Capturing a LinkedIn Profile

1. Visit any LinkedIn profile (`linkedin.com/in/username`)
2. An **Add to Twenty** button appears next to LinkedIn's **More** button:

   | Button State       | Meaning                               |
   | ------------------ | ------------------------------------- |
   | **Add to Twenty**    | Profile not in CRM - click to add                                    |
   | **Update in Twenty** | Profile exists with empty fields LinkedIn can fill - click to add them (hover to see which) |
   | **Open in Twenty**   | Profile exists and is up to date - click to view in CRM              |

   Updating never overwrites a value already in Twenty; it only fills empty fields.

### Capturing a Company

Same process - visit any LinkedIn company page (`linkedin.com/company/name`)

---

## 📋 Data Captured

### People

- ✅ First name & Last name
- ✅ Job title / headline
- ✅ Profile photo (uploaded to Twenty)
- ✅ Location
- ✅ LinkedIn URL
- ✅ Current company: matched to an existing company first; created only when the profile links to the company's LinkedIn page, otherwise saved in the note

### Companies

- ✅ Company name
- ✅ LinkedIn URL
- ✅ Website (when available)
- ✅ Employee count
- ✅ Company logo

---

## 🛠️ Build from Source

```bash
# Clone the repository
git clone https://github.com/YOUR_USERNAME/twenty-crm-extension.git
cd twenty-crm-extension

# Install dependencies
npm install

# Development with hot reload
npm run dev            # Chrome
npm run dev:firefox    # Firefox

# Build for production
npm run build          # Chrome  -> .output/chrome-mv3/
npm run build:firefox  # Firefox -> .output/firefox-mv2/
npm run build:all      # both

# Create distributable ZIPs
npm run zip            # Chrome
npm run zip:firefox    # Firefox (also writes the *-sources.zip addons.mozilla.org asks for)
npm run zip:all        # both
```

The Firefox build uses Manifest V2, WXT's default for Firefox, so the site access the extension needs (LinkedIn and your Twenty server) is granted at install. It sets a fixed add-on ID (`browser_specific_settings.gecko.id` in `wxt.config.ts`), which Firefox requires for synced storage and signing.

---

## 🏷️ Creating a Release

**Option 1: Git Tag**

```bash
git tag v1.0.0
git push origin v1.0.0
```

**Option 2: Manual**

1. Go to GitHub → Actions → "Build and Release Extension"
2. Click "Run workflow"
3. Enter version (e.g., `v1.0.0`)

GitHub Actions will automatically build and create a release with the Chrome and Firefox ZIP files.

---

## 🔧 Requirements

- Chrome or a Chromium-based browser, or Firefox 115+
- Twenty CRM, self-hosted or cloud (tested with 2.54)
- A Twenty API key (Settings → Developers)

---

## ❓ Troubleshooting

| Issue                     | Solution                                                             |
| ------------------------- | -------------------------------------------------------------------- |
| "Connection test failed"  | Check your Twenty URL and that the API key is valid and not expired  |
| Button not appearing      | Refresh the LinkedIn page, check extension is enabled                |
| Profile photo not showing | Check Twenty's file storage is configured                            |
| Company not linked        | No existing company matched and the profile doesn't link to a company page; the name is saved in the "From LinkedIn" note. Add the LinkedIn name to the company's name or `aka` and capture again |

### Debug Logs

- **Page console** (F12): Shows scraping logs
- **Service Worker** (Chrome): Go to `chrome://extensions` → click "Service Worker" under the extension
- **Background script** (Firefox): Go to `about:debugging#/runtime/this-firefox` → click **Inspect** next to the extension. Lines starting with `[Twenty]` show which company was matched and why

---

## 📚 Tech Stack

- [WXT](https://wxt.dev/) - Web Extension Framework
- [Vue 3](https://vuejs.org/) - Popup UI
- TypeScript
- Twenty CRM GraphQL API

---

## 📄 License

MIT

---

## 🔗 Links

- [Twenty CRM](https://twenty.com)
- [WXT Documentation](https://wxt.dev)
- [Report an Issue](../../issues)
