# FORWARD EDGE

[![The intro: an AH-64A Apache hovers over a treeline at dusk, above the FORWARD EDGE title its gun has just written](docs/intro.png)](https://cekuhnen.github.io/forward-edge/)

An AH-64A attack helicopter sim that runs in your browser.

## [▶ Play it now](https://cekuhnen.github.io/forward-edge/)

Nothing to install. You need a keyboard.

<table>
  <tr>
    <td width="50%"><img src="docs/cockpit.png" alt="The cockpit over the home base: the HUD in the window, the wingman's Apache hovering ahead, arched hangars and fuel tanks below"><br>Lifting off from home base with your wingman</td>
    <td width="50%"><img src="docs/town.png" alt="Full HUD view over a town: a church with its tower, town blocks and houses with red roofs, a river and mountains behind"><br>Over a town in the full HUD view</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/night.png" alt="The cockpit at night: an infrared picture in the window and the target camera locked on a T-74 tank 1.29 km away"><br>At night: infrared in the window, the target camera on a T-74</td>
    <td width="50%"><img src="docs/map.png" alt="The sector map: terrain, rivers and roads, enemy units, the primary and secondary objectives, the bases and the front line"><br>The sector map: objectives, enemy units and the front line</td>
  </tr>
</table>

## Getting into the air

1. Press any key to start the intro, and any key again to skip it.
2. In the pilot roster, pick an empty slot, press **Enter**, type a name and press **Enter** to save it. Press **Enter** once more to fly as that pilot.
3. Press **Enter** to move through assignment, mission orders and arming.
4. On the transit screen, press **Space** to man the aircraft.
5. In the cockpit, press **1** and **2** to start the engines.
6. When the radio asks, press **3** to engage the rotor.
7. Once the rotor is up to speed, hold **W** to raise the collective and lift off (**Shift + W** is faster).

Press **P** in flight to pause and see the controls; **S** turns the page.

## Controls

| Key | Action |
|---|---|
| Arrows | Cyclic: pitch and roll |
| W / S | Collective up / down (with Shift: fast) |
| A / D / X | Tail rotor left / right / stop |
| Z | Hover hold |
| L | Height hold: follows the terrain; W / S set the height |
| 1, 2 | Port / starboard engine |
| 3 | Rotor engage / disengage |
| Space | Lock target / fire |
| Tab | Next target (Shift + Tab: previous) |
| B | Enemy nearest the crosshair, never ours; again soon after: the next one out |
| / | Target nearest the crosshair, ours too; again soon after: the next one out |
| , | Targets in view from left to right |
| [ / ] | Next enemy (never our own) / next friendly |
| / , [ ] on the map | Jump the INS cross: nearest the cross, west to east, the enemy's (objectives, known positions, fixes, Hinds), ours; again soon after: the next one. K then fires there |
| / , [ ] on the theater map | A closer look at a brigade: the one furthest forward, west to east, where the enemy is strongest (a brigade leaving our flank open first), ours and either side; it says how far ahead or behind us it stands, its enemy, its chance of gaining ground next turn, and what it does to our flank. A click on a column too |
| Click or tap a box | Lock that unit (every unit in sight has one; Easy shows ours in blue) |
| T | Store the locked target (Shift + T: clear all) |
| G | Spotter: lase / laser off |
| J | Scout helicopter: go forward / move to a new station |
| 4, 5, 6, 7 | AIM-9 / rockets / Hellfire / gun. Pressed again: Starstreak, the other rocket warhead, laser Hellfire or Longbow |
| F / C | Flare / chaff |
| Shift + F / Shift + C (or 0 / 8) | IR jammer / radar jammer, on until pressed again (the R and I lamps show a green square while one runs). Enemy radar hears the radar jammer and finds you if it stays on too long; by night the IR jammer shows in their night sights |
| Q / R / E | Look left / ahead / right |
| Shift + R | Radar sweep (modern Apache, Realistic flight, an engine running): once across 90° ahead, out to 8 km. It finds vehicles and helicopters, not infantry or bunkers, and tells enemy radar where you are. Its centre screen page shows what it found: click a contact to lock it (or store it, beyond the target camera's reach), or T with nothing locked to store them all. The radar sits on the mast, 2.5 m above your eyes: with only the mast over a crest it sees and you stay hidden. Put the INS cross on the place you want to look at and climb slowly behind the crest: the HUD says RDR BLKD, then RDR PEEK (sweep now), then RDR OPEN (you show too) |
| ' (the key right of ;) | Thermal scan: the gunner looks once across 90° ahead in 8 seconds, out to 6 km, and nobody hears it. It finds warm vehicles, helicopters and, within 2.5 km, soldiers; not bunkers. It needs your own line of sight, so you are in the open while it runs, and it lets go of the lock. Press again to stop. Contacts show on the THERMAL page and pick and store as the radar's do, but a Longbow still needs a radar contact |
| N / Shift + N | Centre screen page forward / back: target camera, map, camera below, messages (or click the screen) |
| 9 | Centre screen: swap between target camera and map |
| = | Fast time (x2) in flight and on the map; drops back for a missile, a hit or a landing |
| - | Zoom the centre-screen map (steps out, then back in close) |
| M | Sector map |
| I | Damage report (pauses) |
| H / U | Full HUD view / window HUD |
| V / O | Sound / retro pixel look |
| P or Esc | Pause: the keys, and S for the next page (flying, combat, spotters) |

### Controller

Any controller with the standard layout works (Xbox, PlayStation and most others on a Mac, in Chrome or Safari). Press a button to wake it. The keyboard keeps working beside it.

| Button | Action |
|---|---|
| Right stick | Cyclic: pitch and roll |
| Left stick | Up / down: collective. Left / right: tail rotor |
| RT / LT | Lock target and fire / next target |
| Hold LT, let go | Enemy nearest the crosshair |
| Hold LT + D-pad | Up: target ahead. Down: left to right. Left: next enemy. Right: next friendly. On the map: jump the INS cross. Theater map: a closer look at a brigade |
| Hold LT + D-pad left / right on the radar page | Brackets step from contact to contact, left to right, starting on the lock or the one nearest the nose. Let go of LT to pick it: locked, or stored if it is beyond the target camera's reach |
| RB / LB | Next weapon (hold: thermal scan) / store the locked target (on the radar page with nothing locked: store all its contacts) |
| A / B | Chaff / flare |
| X | Hover hold |
| Y | Height hold. On the ground: start engines, then engage rotor, then shut down |
| L3 / R3 (click the sticks) | Spotter laser / scout helicopter |
| D-pad | Look left / ahead / right; down turns the centre screen page. Hold UP: radar sweep (modern Apache, Realistic flight) |
| Back | Sector map (the right stick moves the INS cross) |
| Start | Pause (RB: next page; the first page shows these buttons). Hold: fast time (x2) |
| In menus | Either stick moves a pointer, A picks, B goes back, D-pad moves |

No keyboard needed for typing either: when a controller is in use (or on a touch screen such as an iPad), the pilot's name and the countersign get a grid of letters. The D-pad moves, A types the letter, B deletes, START finishes; on a touch screen tap the letters, then OK.

### Your own keys and mouse flying

Every flight key can be moved: open **KEYS** from the summary page (K) or from the pause card (C). Click an action, then press the new key. If another action had that key, the two swap. RESET ALL puts everything back. P, Esc and Enter stay where they are. The pause card and the radio's prompts name the keys you chose.

**Mouse flying** is an option on the same page. In flight, click on the view and the mouse becomes the stick: push it away to dip the nose, pull it back to raise it, move it sideways to bank. Let it rest and the stick drifts back to the middle. The wheel moves the collective, the left button locks and fires, the right button picks the next target, and Esc gives the mouse back. A small box at the top right shows where the stick is.

**Sidestep.** In Realistic flight, bank left or right from a hover and the helicopter slides sideways while the nose stays put. Use it to peek out around a hilltop, fire, and slip back into cover. Level the cyclic and bank briefly the other way to stop the slide. In Easy flight, left and right always make a banked turn.

### On an iPad

Open the game in Safari, tap Share, then **Add to Home Screen**. From the home screen it opens full screen, without Safari's bars, and fills the iPad's 4:3 screen in landscape. Held upright, it waits behind a card until you turn it sideways. A Bluetooth controller (Xbox, PlayStation and others) flies it, and the letter grid types names and countersigns without a keyboard.

**With nothing but your fingers**, the cockpit gets touch controls:

| Control | Action |
|---|---|
| Left thumb pad (lower left) | Up / down: collective (let go and it stays). Left / right: tail rotor |
| Right thumb pad (lower right) | Cyclic; springs back when you let go. On the map it moves the INS cross |
| START / ROTOR / STOP / HEIGHT | Start-up steps on the ground, height hold in the air |
| HOVER, FLARE, CHAFF, LASE, SCOUT | Left side of the canopy (LASE and SCOUT when you have spotters) |
| IR JAM, RDR JAM | Below CHAFF, in the same column: the IR and radar jammers, lit while on; tap again to turn off |
| SCAN | Beside FLARE: the thermal scan, silent, 90° ahead out to 6 km in 8 seconds; lit while it runs, tap again to stop |
| RADAR | Beside CHAFF, on the modern Apache in Realistic flight: one sweep of the mast radar, 90° wide and 8 km out (an engine must be running). The centre screen shows what it found. Tap a contact to lock it, or to store it if it is beyond the target camera's reach. STORE with nothing locked stores them all. The sweep tells enemy radar where you are |
| WEAPON, TARGET, STORE, FIRE | Right side; hold FIRE to keep firing, hold TARGET for the enemy nearest the crosshair |
| AHEAD, L-R, ENEMY, OURS | Beside WEAPON and TARGET: the target nearest the crosshair, left to right, the next enemy, the next of ours. On the map they jump the INS cross |
| PAUSE, MAP, X2, LOOK L, FWD, LOOK R | Along the top. X2 is fast time, lit while it runs (also on the map) |

A thumb pad starts wherever your thumb lands in its corner. Taps anywhere else still work: a tap on a unit's box locks it, the centre screen turns its page (on the radar page, tap its title; a tap on the picture picks a contact, and again on the same spot the next one there), the map takes a spot. On the pause card, tap a line to use it.

## Spotters

Some missions give you a spotter with a laser designator, so your Hellfires can hit a target you can't see. Fire from behind a hill and never show yourself. The mission orders say which one you have, if any.

**Ground team.** A small team dug in on high ground near the primary objective. On the map they're a blue box, with a green arc at the objective.

- Press **G** and they lase your locked target if they can see it, else your first stored target, else the most dangerous armour in sight. Finding it takes 6–10 seconds; then the laser stays on for 25 seconds, moving to the next target after each kill. After that they need 40 seconds to move. **G** again turns the laser off.
- With their laser on and no lock of your own, **Space** fires on their laser. Hold it to fire one after another.
- In Realistic flight a laser Hellfire only sees their laser spot if you fire from inside the green arc. A Longbow doesn't need to: it homes with its own radar, but it only takes a target your mast radar found (**Shift+R**) in the last 30 seconds. The HUD says SWEEP when your lock isn't one yet.
- If they're spotted while lasing they get pinned down: kill the two enemies shooting at them within about 40 seconds, or the team is lost. A Hind nearby makes them go quiet until it leaves.

**Scout helicopter (OH-58D).** It waits on the pad at home until you send it.

- Press **J** and it flies low to a station near the primary, on the side facing you. The trip takes a couple of minutes, so send it early. When it arrives it stores up to 4 targets for you. **J** again moves it to a new station facing where you are now.
- **G** lases, just as with the ground team. After each laser call it moves to a new spot by itself.
- If spotted it takes a hit and moves. Nearby anti-aircraft guns and missiles hurt it in flight. A Hind that sees it hunts it: the scout runs to you, and you have about a minute to shoot the Hind down (the Sidewinder's job).

Losing either one counts as losing one of your own units. For a summary in the game, pause and press **S** twice.

## Wingman

Before take-off, on the "Proceeding to helibase" screen, press **W** (or click) to take **WOLF 2**, an AI-flown Apache, along. It waits on the pad and lifts when you do. In flight press **.** (full stop) and then a number:

1. **Follow**: it flies about 300 m off your right side and fights only Hinds that come close.
2. **Hold**: it hovers low in the nearest cover and stays there.
3. **Engage**: it goes after your lock, or your first stored target. It closes until it can see the target, fires, and comes back to your wing.
4. **Hunt**: it attacks what it sees, the most dangerous first, and goes looking when it sees nothing.
5. **Return**: it flies home and lands, out of the fight.

It carries 8 Hellfires and its gun. Air defence and Hinds can shoot it down, and then it counts as one of your own units lost. It shows on the map in blue.

## Help costs points

Asking for help lowers your score:

- each laser call to a ground team or the scout: **-50**
- sending the scout forward: **-100**, and moving it again: **-50**
- taking the wingman: **-200**, and its kills give you only half their points (they still count for the objectives)

The debriefing shows the help taken off.

## The radio

Your gunner calls kills, Hinds that have seen you (by clock bearing), bingo fuel and empty racks. Sometimes a ground unit asks for help with the secondary objective. Pause and press **S** until the RADIO page to read the last messages. On that page, **R** turns on spoken radio: your browser reads the messages aloud, in whatever voice it has.

## The front line

Each pilot has a front line in each region: a red dashed line across the map, with our bases south of it and the enemy north. Both objectives push it 2 km north, one objective 1 km, and a mission with neither lets it slip 1 km south. Forward bases the line falls back past are overrun: no landing or rearming there until you take the ground back. Push the line 8 km north and the region is won: an Air Medal, and a new offensive starts from the start line. Training ignores the front.

## Bridges

On RUGGED terrain every road over a river crosses on a concrete bridge. With the war on (**WAR (W)** on the assignment page, ZONES), a bridge is a choice with a price, because a bridge that is down is down for both sides. No supply crosses that river there, and attacks across it go in at half strength: theirs, and ours too.

**Dropping one.** Two Hellfire hits drop a span; rockets take about a dozen; the gun does nothing to concrete. A bridge can't be locked: with Hellfires selected and nothing locked or stored, **Space** fires at the span under the crosshair, out to 7 km. Whatever stands on the span goes down with it. A pontoon sinks to one Hellfire or four rockets.

**Between missions.** Falling back, the enemy blows the bridges behind it. Either side can lay a pontoon across a cut river (one lane, half the supply), and whoever holds both banks rebuilds a fallen span in 6 turns.

**The missions:**

- **DROP THE BRIDGE.** On the war map, in place of breaking up their attack, when it would cross by the last bridge on that river and going in at half would blunt it. The card says what dropping it costs us as well. At a 1st-line crossing, a pair of ZSUs guards it from their bank.
- **TAKE THE BRIDGE INTACT.** Our attack goes over the last bridge on its river, and the column has to reach the far bank. Enemy sappers wait at the far end. When the column comes within 2 km they may wire the bridge: kill both of their trucks within 45 seconds (or before), or it goes up in front of our tanks.
- **SAPPERS AT THE BRIDGE.** Flash traffic: a BTR and two engineer trucks drive to the bridge our next attack needs. Stop both trucks before the charges go off.
- **HOLD IT.** Flash traffic: the Hind raid can go for that bridge instead of a forward base. Meet the two Hinds on their way in; over the bridge, they drop a span in about 3 minutes.

**Traffic.** Convoys, supply trucks and columns stop short of a bridge that is down and bunch up there: an easy target. The enemy turns back after 2 minutes; our own columns hold at the river. Where there is a pontoon, they cross on it.

## Replay

After a mission, press **M** on the debriefing (or click MAP) to see where you flew. The track is coloured by height: cyan low, yellow medium, red high, so you can see where you were exposed. Markers show where you were spotted, fired, were hit, made kills and landed. **Space** plays it back at 60x speed, the arrow keys step from one moment to the next, and **Esc** goes back.

## Running it on your own computer

With [Node.js](https://nodejs.org/) 24 installed:

```bash
npm install
npm run dev
```

Then open the address it prints.

## Painting your own art

Every picture is drawn by code, so the game needs no image files. You can swap in your own paintings: put a PNG in a `public/` folder and set its path in one line of code. If the file is missing, the game keeps the drawn version.

| Picture | Size (logical pixels; paint at 4x) | Where to set the path |
|---|---|---|
| Cockpit, front / left / right | 320 x 200, window and centre screen transparent | `ART_IMAGES` in `src/ui/cockpitLayout.ts` |
| Style portraits (regular, volunteer, hazardous) | 26 x 30 | `PORTRAIT_IMAGES` in `src/ui/art/images.ts` |
| Medal ceremony | 320 x 118, leave the open case empty | `CEREMONY_IMAGE` in `src/ui/art/images.ts` |

Paths are written without a leading slash, e.g. `'art/ceremony.png'` for `public/art/ceremony.png`. A logical pixel shows 1.2 times taller than it is wide. Add `?template` to the address to see guide boxes over the cockpit and the ceremony: anything inside them is drawn by the game.
