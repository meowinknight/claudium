# Claudium

A dark Electron web browser for Windows, styled after the Claude desktop app.

- Tabs in a sidebar, with groups you can rename, collapse and drag between
- One box to search or enter an address, with nine search engines
- Private tabs, split view, find in page, bookmarks, history and downloads
- A side panel showing page details and memory use
- Clawd on the new tab page: he types along, drinks coffee, dances, naps, and goes looking when a page can't be found

## Install

Download `Claudium-Setup-x.y.z.exe` from [Releases](../../releases/latest) and run it. The installer isn't code-signed, so Windows SmartScreen may warn you: choose **More info**, then **Run anyway**.

## Run from source

```
npm install
npm start
```

`npm test` runs the address parser tests. `npm run dist` builds the installer into `dist/`; keep the project in a short path, because the installer compiler can't handle paths over 260 characters.

## Known issues

- Sites asking for your location are refused without a prompt.

## Credits

Base theme from [open-claude-ui](https://github.com/Caho1/open-claude-ui) (MIT). Headline font is Newsreader (OFL). Both licences are in `ui/vendor`.

Clawd is Anthropic's mascot. The animations here are drawn from scratch in `ui/clawd.js`. The idea of giving him moods comes from [ClaudeNotch](https://github.com/CraftStick/ClaudeNotch); none of its code or artwork is included.

To use GIFs instead, put them in `%APPDATA%\Claudium\clawd` and restart. Claudium looks for ClaudeNotch's file names (`looking-around.gif`, `coffee.gif` and so on) and lets him rest between animations. Check that their licence allows your use.

This is an unofficial project, not affiliated with or endorsed by Anthropic.
