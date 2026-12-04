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

Branch Board creates a **Branch Board** folder in your Drive. It can only see the files it creates. Move that folder into Readables if you like; syncing follows it. Boards are also kept on the device, so the app works offline. Google sign-ins last about an hour. The app renews them quietly a few minutes before they run out, and if the browser blocks that, on your next tap anywhere on the page. Only if both fail does it ask you to tap Reconnect, and nothing is lost meanwhile.

### How syncing works across devices

- Boards are merged **card by card**, not file by file. Two devices can edit different cards of one board and both edits are kept.
- Before every upload the app looks at Drive's copy. If another device changed it, the two are merged first, then sent.
- While the page is open and online the app also checks Drive about once a minute, and when you come back to the tab. Changes from another device appear in place without moving your view or selection.
- If the same card's words were changed on two devices, the newer wording stays and the older is kept beside it as a **Conflict copy**, so nothing is lost.
- Panning and zooming are saved on the device but are not sent to Drive.
- Deleting a board on one device does not delete it on the others. They keep their copy.
- Device clocks should be roughly right (within a minute): "newer" is decided by the time each device recorded.

## Chat links and the Android Share menu

- **Chat link** (bottom bar) adds a card holding the address of a chat in any AI app: ChatGPT, Claude, Gemini, DeepSeek, Perplexity, or anything with a web address. The app is recognised from the address. Tap **Open chat** to go back to that chat.
- **Paste as branch** on a link card takes a passage you copied from that chat and adds it under the card as one whole card (not split up). Highlight words in it to branch from just that part.
- Once the app is installed on Android, **Branch Board appears in the Share menu**. Share a passage or a chat link from another app and choose where it goes: under an existing chat card, under a new one, or on its own. If you installed the app before this feature existed, remove it from the home screen and add it again so Android learns about Share.
- DeepSeek and Perplexity are in the AI apps list, switched off until you turn them on in More, AI apps and models.

## Board file format

`.branchboard` files are ZIP files holding `board.json` (format `branch-board/2`) and an `assets` folder of images and files. Text-only JSON from the Claude version of Branch Board imports directly.

## Your boards, and updates

**Boards** (top left) opens a home screen with one card per board. Each card shows a small map of its branches, the title, how many questions and notes it has, and when it last changed. Tap a card to open it. The dashed **New board** card starts a blank board. Search looks through board titles and the words inside notes. **Pin** keeps a board at the top and **Colour** gives it a coloured edge; both are remembered on this device only. **Delete** asks first. The app still opens on the board you were last using.

The app updates itself: it opens from a saved copy, fetches the newest files in the background, and tells you "A new version is ready" with a Reload button. To check by hand, open **More** and tap **Check for updates**; the version number is shown on that row. When you release a new version, raise `VERSION` in app.js and the cache name in sw.js (`bb-vN`) together.

## Report a problem (bug tab)

Tap the small bug tab at the top centre of any screen. Branch Board captures the screen and the app's state and performance, then you can:

- **Draw** on the screenshot, **double-tap** anywhere to leave a numbered note (or use **Note** mode and tap once), and **Undo** the last mark.
- Tap **Done**, add an overall comment, and **Send to my Drive**. The report goes to `Branch Board / Bug reports` on Google Drive as `bug-DATE-TIME-report.json`, `…-annotated.png` and `…-screenshot.png`. If Drive is not connected, use **Share…**, **Copy as text** or **Save files**.
- Then tell Claude: "check my latest bug report". The report lists, for every note, the page element under it, plus device, viewport, load and frame timings, long tasks, memory, storage, service worker state, layout checks (overlaps, small tap targets, clipped text), visible cards, recent network calls and recent errors. The board's cards are only included if you tick the box.

The screenshot library (`html2canvas.min.js`) is bundled and loaded only when you tap the tab.
