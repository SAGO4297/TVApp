# Android TV app: set up once, then share with friends and family

Friends do **not** need your laptop. Everything runs in Cloudflare: your laptop is only needed
to upload videos (or not even that, the admin page works from a phone).

How friends get in:

- You turn on **Family access** on the admin page. That makes one code, like `K7QP-2MXA`.
- The code can be **built into the app**. Then a friend installs it and the library opens straight away. No pairing, no typing.
- Every TV that joins still appears under **Devices** on the admin page, with its name and when it was last used. You can remove any single TV, make a new code, or turn family access off.
- Each TV remembers its own resume points.

All commands below are for **PowerShell on Windows**, from your repo folder `C:\Users\sahil\TVApp\TVApp`.

## 1. Update the backend (once)

```powershell
git fetch origin
git checkout claude/project-thread-rbqbw6     # after the pull request is merged: git checkout main; git pull
cd backend
npm install
npm run db:migrate:remote                     # adds family codes and per-TV resume points
npm run deploy
cd ..
```

Open https://tv-stream.sahil-tv.workers.dev/admin/, find **Family access**, and press **Turn on (make a code)**.

## 2. Tell GitHub how to build the app (once)

On GitHub, open the repository → **Settings** → **Secrets and variables** → **Actions**.

| Tab | Name | Value |
| --- | --- | --- |
| Variables | `TVSTREAM_API_BASE` | `https://tv-stream.sahil-tv.workers.dev` |
| Secrets | `TVSTREAM_FAMILY_CODE` | the code from the admin page (leave out if friends should type it) |
| Secrets | `TVSTREAM_ADMIN_TOKEN` | your `ADMIN_TOKEN`, so the build can upload the app to your Worker |
| Secrets | `TVSTREAM_KEYSTORE_BASE64` | your signing key (step 3, recommended) |
| Secrets | `TVSTREAM_KEYSTORE_PASSWORD` | the password you chose for it |

This repository is public. GitHub secrets stay private, and when a family code is built in the
workflow does **not** attach the APK to the run, so strangers cannot download it from GitHub.

## 3. Make a signing key (once, recommended)

Without your own key every build is signed with a throwaway key, and a new version will only
install after the old one is uninstalled. With a key, updates install over the top.

```powershell
winget install EclipseAdoptium.Temurin.17.JDK
# open a NEW PowerShell window so keytool is on the PATH, then:
keytool -genkeypair -keystore "$HOME\tvstream-release.p12" -storetype PKCS12 -alias tvstream -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=TV Stream"
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\tvstream-release.p12")) | Set-Clipboard
```

`keytool` asks for a password twice. Paste the clipboard into the secret `TVSTREAM_KEYSTORE_BASE64`
and the password into `TVSTREAM_KEYSTORE_PASSWORD`. Keep `tvstream-release.p12` and the password
somewhere safe (a password manager): if you lose them, friends have to uninstall to get updates.

## 4. Build the app

GitHub → **Actions** → **Android app** → **Run workflow** → pick the branch → **Run workflow**.
It takes about 5 minutes. The run's summary says what was built in and where the app went.

- With `TVSTREAM_ADMIN_TOKEN` set, the app is uploaded to your Worker. The admin page shows the version under **Family access → Android TV app**.
- Without it, and without a built-in code, download `TVStream-apk` from the run and upload it on the admin page.

## 5. Install on an Android TV / Google TV (what you send your friends)

Send them this, with your code filled in (the admin page shows the exact link):

> 1. On the TV, open **Google Play** and install **Downloader** (by AFTVnews).
> 2. Allow it to install apps: **Settings → Apps → Security & restrictions → Unknown sources → Downloader → On**.
>    (On some TVs this is under **Settings → Device Preferences → Security & restrictions**.)
> 3. Open **Downloader**, type `tv-stream.sahil-tv.workers.dev/get/K7QP2MXA` and press **Go**.
> 4. Press **Install**, then **Open**. Find **TV Stream** later on the home screen under *Apps*.

If the code is built in, the library opens at once. If not, the app asks for the code once.

The download link only works with the current family code, and wrong codes are blocked after 10 tries.

### Installing from your Windows PC instead (ADB)

Handy for your own TV, or if Downloader is not available:

```powershell
winget install Google.PlatformTools
# On the TV: Settings → System → About → press "Android TV OS build" 7 times (developer mode on),
# then Settings → System → Developer options → turn on USB debugging (or Wireless debugging).
adb connect 192.168.1.50                       # the TV's IP: Settings → Network & Internet
# On newer Google TVs with Wireless debugging: use "Pair device with pairing code" there and run
#   adb pair 192.168.1.50:<port>   then   adb connect 192.168.1.50:<port>
adb install -r "$HOME\Downloads\TVStream.apk"  # accept the prompt on the TV the first time
```

## Everyday tasks

| You want to | Do this |
| --- | --- |
| Ship an update | Re-run the **Android app** workflow. Friends open the same Downloader link and install over the old version. |
| Stop one TV | Admin page → **Devices** → **Revoke** next to it. |
| The code leaked | Admin page → **New code** (tick *Also sign out TVs that joined with a code* if needed). Update the `TVSTREAM_FAMILY_CODE` secret, re-run the workflow, send friends the new link. |
| Stop sharing completely | Admin page → **Turn family access off** (tick the box to also sign everyone out). |

## Using the app

| Remote | Library | Player |
| --- | --- | --- |
| D-pad | Move between posters | Shows the controls, then moves between them |
| OK | Play (asks *Resume* or *Start over* if you stopped part way) | Play / pause |
| ◀ ▶ on the timeline | | Seek |
| Play/Pause, ⏪ ⏩ keys | | Play / pause, 10 s back, 30 s forward |
| Back | Exit | Back to the library (position saved) |

**Settings** at the bottom of the library has *Refresh* and *Disconnect this TV*.

## Building on your own computer (optional)

Not needed, GitHub builds it. If you install Android Studio later: copy
`android/config.local.properties.example` to `android/config.local.properties` (ignored by git),
fill it in, open the `android` folder in Android Studio and press Run, or run
`.\gradlew.bat assembleRelease` inside `android`.

## Notes

- **Google Play** later: the app is already a normal Android TV app. Play needs a developer account ($25 once), an app bundle (`.\gradlew.bat bundleRelease`) and a privacy policy. Use *Internal testing* to share with up to 100 people by email without a public listing.
- **Samsung friends**: the Samsung app cannot be handed out the same way, because each Samsung TV must be added to your Tizen certificate. You can add `familyCode` to `tv-app/js/config.local.js` so your own Samsung TV skips pairing.
- **Cost**: R2 has no download (egress) fees, so more viewers cost little. The free Workers plan allows 100,000 requests a day, far more than a few TVs use.
