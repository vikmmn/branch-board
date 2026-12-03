# Branch Board v2

Branch any AI's replies into cards on a canvas. Branch Board writes the prompt with all the context and suggests which AI app, model and effort to use. You paste the prompt into that AI app, then paste the reply back and it becomes cards.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page |
| `core.js` | The board logic: model, splitter, context packer, recommender, layout. No screen, no storage, so a Serendipity plugin can reuse it as is. |
| `app.js` | The standalone shell: canvas, cards, sheets, device storage, export |
| `style.css` | The look |
| `manifest.webmanifest`, `sw.js`, `icon-*.png` | Make it installable and let it work offline |

## Put it online free with GitHub Pages

1. Create a new public repository on GitHub, for example `branch-board`.
2. Upload all the files in this folder to the repository's main branch.
3. In the repository's Settings, open Pages, set the source to the main branch and the root folder, then save.
4. After a minute the app is live at `https://<your-username>.github.io/branch-board/`.
5. Open that address on your tablet. In Chrome's menu, choose Install app or Add to home screen.

After the first visit it also works offline. Boards stay in the browser on that device. Use More, then Export board file, to move a board to another device.

## Save boards to Google Drive (one-time setup, about 10 minutes)

Drive sync works on the hosted copy (GitHub Pages), not in the preview inside Claude. Google needs a client ID that belongs to you:

1. Go to console.cloud.google.com and create a project, for example "Branch Board".
2. In APIs and Services, open the Library and enable the **Google Drive API**.
3. Set up the OAuth consent screen: choose External, fill in the app name and your email, and add your own Google account as a test user.
4. In Credentials, create an **OAuth client ID** of type **Web application**. Under Authorised JavaScript origins, add your Pages address without a path, for example `https://your-username.github.io`.
5. Copy the client ID, which ends in `.apps.googleusercontent.com`.
6. In Branch Board, open More, then Google Drive sync, paste the client ID and tap Connect.

Branch Board creates a **Branch Board** folder in your Drive. It can only see the files it creates. Move that folder into Readables if you like; syncing follows it. Boards are also kept on the device, so the app works offline. Google sign-ins last about an hour, so after that the app asks you to tap Reconnect, and nothing is lost meanwhile.

## Board file format

`.branchboard` files are ZIP files holding `board.json` (format `branch-board/2`) and an `assets` folder of images and files. Text-only JSON from the Claude version of Branch Board imports directly.
