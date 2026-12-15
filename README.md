# Eff1gy Arca

<img src="assets/logo.png" width="160" alt="Arca's banker">

*the bank.*

Keeps your Pokemon between games. Open a save from any game [Eff1gy](https://github.com/graypfroot/eff1gy) reads, drag Pokemon into Arca, open another save, drag them back out. Any direction works, Emerald into Platinum or Scarlet into Red, as long as the game has that species.

## Download

| | |
|-|-|
| Windows | [Arca-Setup.exe](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-Setup.exe) |
| Mac (Intel and Apple Silicon) | [Arca-mac.dmg](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-mac.dmg) |
| Ubuntu, Debian, Mint, Pop!_OS | [Arca-ubuntu.deb](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-ubuntu.deb) |
| Any other Linux | [Arca-linux.AppImage](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-linux.AppImage) |

Windows and Linux update themselves, Arca shows a restart button when a new one is ready. Mac tells you there's a new version and links you here. The Mac app isn't signed by Apple, so the first time, right-click it and pick Open.

> **Not for competitive play.** Eff1gy does not approve of cheating in competitive games. Do not use genned pokemon in competitive play.

- open saves from files, your emulators, or straight off your 3DS and Switch through [Eff1gy Link](https://github.com/graypfroot/eff1gy/wiki/Eff1gy-Link)
- 100 boxes, 3,000 Pokemon, with search and a box overview
- party Pokemon, whole boxes at once, and eggs (eggs only go back into the same kind of game they came from)
- every Pokemon in Arca gets checked with Eff1gy's legality checker for the game it came from, and gets a dot if something's off
- in Eff1gy, right-click a Pokemon and Send to Arca. In Arca, Edit in Eff1gy opens the save you have open
- keeps each Pokemon's original data, so putting one back into the same kind of game is exact
- moving one to another generation brings over everything that game has (moves, item, ball, ability, nature, shininess) and tells you what got left behind
- the bank lives on your PC and keeps the last 30 versions as backups. cloud comes later
- a Pokemon you take out stays in the bank file until the save it went into is written, so closing early never loses one

## Cloud backup

Hit Cloud and turn it on. On a second PC, type the same number and Arca keeps both in sync: it picks up the newer bank on its own and only asks when both changed.

When you turn it on, Arca gives you a 24-character account number, and that number is your whole login. No email, no password, nothing about you.

- the number never leaves your PC. Arca turns it into a login key, and the server only keeps a scrambled version of that
- the server only takes real Arca banks. Every Pokemon gets opened with Eff1gy's own code and checked before anything is stored, so nothing that isn't Pokemon can go in
- banks are locked on disk with a key only your number can make
- lose the number and the cloud copy is gone for good. The bank on your PC is still fine

## Running it

```
git clone --recursive https://github.com/graypfroot/eff1gy-arca
cd eff1gy-arca
npm install
npm run dev
```

That opens it in the browser. For the desktop app, leave that running and run `npm run app:dev` next to it.

The save code comes straight from Eff1gy (it's a submodule), so both read saves the exact same way.

## Credits

The banker is from Bob's Burgers, © Fox. Fan project, nothing here is for sale.

GPL-3.0, same as Eff1gy.
