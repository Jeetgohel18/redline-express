# Redline Express

A 3D arcade bus racing game for the browser. Plain ES modules and a bundled copy of Three.js: no build step, no image or sound files (everything is generated in code).

## Run it

    npm install
    npm start

Then open http://localhost:3000. `server.js` serves the game and connects online players.

## Put it online

Online play needs `server.js` running, so use a host that runs a Node process or the included `Dockerfile` and supports WebSockets. It reads `PORT` from the environment. Run one instance only: rooms live in its memory.

On a purely static host the game works, but only single player. To keep the files on a static host and run `server.js` elsewhere, set `SERVER` at the bottom of `js/data.js` to its address.

## How online play works

Players meet in rooms of up to 8 with a four-character code. The first player in is the host: they pick the map and laps and start the race, and their browser drives the computer buses. If they leave, the next player takes over. Each browser simulates its own bus and shares its position 20 times a second; the others predict it in between. There is no server-side cheat checking, so treat results as friendly.

When the game is opened as a claude.ai artifact it uses that page's room feature instead of `server.js`.

## Where things are

| File | What it does |
| --- | --- |
| `js/data.js` | Maps, buses, rivals, difficulty, prices. Start here to tune or add a map |
| `js/track.js` | Turns map points into a smooth, banked road |
| `js/world.js` | Terrain, road, bridges, tunnels, scenery, sky, weather |
| `js/textures.js` | Painted surfaces |
| `js/gfx.js` | Rendering pipeline: baked HDR sky, soft shadows, ambient occlusion, light shafts, mirrors, motion blur, colour grading |
| `js/bus.js` | Bus and traffic models |
| `js/race.js` | Driving physics, rivals, contact, laps |
| `js/effects.js`, `js/audio.js` | Smoke, sparks, skid marks; engine, horn, music |
| `js/net.js`, `server.js` | Online rooms, state sharing, relay server |
| `js/main.js` | Menu, HUD, camera, input, main loop |

## Graphics levels

| | Low | Medium | High | Ultra |
| --- | --- | --- | --- | --- |
| HDR sky and image-based lighting | yes | yes | yes | yes |
| Normal, roughness and occlusion maps, translucent foliage and snow | | yes | yes | yes |
| Shadows, bloom, colour grading | | yes | yes | yes |
| Shadows that soften with distance, ambient occlusion, light shafts, motion blur, mirrored wet road and sea | | | yes | yes, finer |

Phones start on Medium, computers on High. If a race runs slowly the game lowers its resolution, then switches off the most expensive effects. Per-map colour grades and light-shaft strength are `grade` and `vol` in `js/data.js`.

Handy while testing: `?map=city&bus=coach&gfx=0` picks the map, bus and graphics level; `?auto=1` lets the computer drive your bus.

Progress is saved in the player's own browser. Three.js is MIT licensed (`vendor/three-LICENSE.txt`).
