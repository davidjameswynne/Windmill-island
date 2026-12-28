# Star Legacy - multiplayer server

Everyone who opens your server's web address can play together. No Claude account or sign-in is needed.

## Website and installable app
Your address now shows a home page (with Play and Install buttons). The game itself is at /play.
It is an installable web app (PWA): on Android/Chrome/Edge tap "Install app"; on iPhone use Safari > Share > Add to Home Screen.
Installing needs the site to be on https (Render, Railway and Fly.io give you https automatically).
To make a Play Store app from it, paste your https address into pwabuilder.com and choose Android.
Your host key link is now: https://your-address/play?key=choose-a-secret

## Run it on your own computer (to try it)
1. Install Node.js (version 18 or newer) from nodejs.org.
2. Open a terminal in this folder and run:
   - Mac/Linux:  ADMIN_KEY=choose-a-secret node server.js
   - Windows (PowerShell):  $env:ADMIN_KEY="choose-a-secret"; node server.js
3. Open http://localhost:3000 in your browser.
   Friends on the same Wi-Fi can open http://YOUR-COMPUTER-IP:3000

## Put it online so anyone can join
Upload this folder to any host that runs Node.js, for example Render, Railway, Fly.io or Glitch.
- Start command: node server.js   (there is nothing to install, it has no dependencies)
- Set an environment variable ADMIN_KEY to a secret only you know.
- The host gives you a web address like https://windmill-island.onrender.com. Send that to friends.

## Being the host (owner)
Open your address with your key on the end:  https://your-address/play?key=choose-a-secret
You then get the Admin button (levels, ultimate, fly) and "Summon all players to my server".
Nobody else sees them. Never share the key. If you don't set ADMIN_KEY, nobody is the host.

## Servers inside the game
Tap "Servers" (bottom right) and join a code. People on the same code see each other.
The Server 1 and Server 2 quick buttons use the codes mill-k7x2 and isle-q9m4.

## Notes
- The game loads the 3D library (Three.js) from the internet, so players need to be online.
- Progress (levels, items) is saved in each player's own browser.
- Each player runs their own enemies and bosses. Players can see each other but fights are not shared.
- The Ronaldo, Messi and Neymar names are in the game. Rename them before posting it publicly.

## Player accounts
Accounts are off until the server has a database. Set the environment variable `DATABASE_URL` to a Postgres connection link
(for example from neon.com). The tables are made automatically. Passwords are stored scrambled (scrypt), never as plain text.
