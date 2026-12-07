# Print4you prototype (Option B)

A clickable prototype of Print4you: upload a document, pick nearby printing station, pay, and collect with a pickup code.

The start page lists 44 scenarios. **Open** starts the prototype at that moment in a new tab.

## Run it on your computer

```bash
npm install
npm run dev
```

Then open the address it prints (usually http://localhost:5173).

## Deploy on Vercel

1. Push this folder to a GitHub repository.
2. In Vercel, choose **Add New → Project**, import the repository and keep the defaults (Framework: Vite, Build command `npm run build`, Output `dist`).
3. Deploy. Every push to the main branch updates the live link.

## How it works

- `src/screens/*.dc.html` are the screens exported from the Print4you design file.
- `src/dc.jsx` turns those screen files into React components, including their animations, state and links.
- `src/App.jsx` shows the scenario list at `/#/` and a single screen at `/#/s/<ScreenName>`, scaled to fill the window.

To update a screen, replace its file in `src/screens/` with a newer export.
