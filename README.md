# eff1gy arca

[![downloads](https://img.shields.io/github/downloads/graypfroot/eff1gy-arca/total?label=downloads)](https://github.com/graypfroot/eff1gy-arca/releases) [![latest downloads](https://img.shields.io/github/downloads/graypfroot/eff1gy-arca/latest/total?label=latest%20release%20downloads)](https://github.com/graypfroot/eff1gy-arca/releases/latest) [![release](https://img.shields.io/github/v/release/graypfroot/eff1gy-arca?label=version)](https://github.com/graypfroot/eff1gy-arca/releases/latest) [![release date](https://img.shields.io/github/release-date/graypfroot/eff1gy-arca?label=released)](https://github.com/graypfroot/eff1gy-arca/releases/latest) [![stars](https://img.shields.io/github/stars/graypfroot/eff1gy-arca?style=flat)](https://github.com/graypfroot/eff1gy-arca/stargazers) [![forks](https://img.shields.io/github/forks/graypfroot/eff1gy-arca?style=flat)](https://github.com/graypfroot/eff1gy-arca/forks) [![watchers](https://img.shields.io/github/watchers/graypfroot/eff1gy-arca?style=flat)](https://github.com/graypfroot/eff1gy-arca/watchers) [![issues](https://img.shields.io/github/issues/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca/issues) [![closed issues](https://img.shields.io/github/issues-closed/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca/issues?q=is%3Aclosed) [![last commit](https://img.shields.io/github/last-commit/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca/commits/main) [![commits](https://img.shields.io/github/commit-activity/m/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca/commits/main) [![license](https://img.shields.io/github/license/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca/blob/main/LICENSE) [![language](https://img.shields.io/github/languages/top/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca) [![repo size](https://img.shields.io/github/repo-size/graypfroot/eff1gy-arca)](https://github.com/graypfroot/eff1gy-arca)

*the bank.*

this is a direct counter to pokemon bank and pokemon home. bank charged you every year, only ran on a 3ds, and since the eshop closed you can't even get it unless you already had it, or you've got cfw and go digging, and even that's a whole chore. home wants a nintendo account, holds 30 pokemon unless you pay for premium, and anything from the 3ds games goes in one way and never comes back out. both make you jump through hoops and pull your hair out just to move your pokemon around. arca is free, there's no account, and it moves them whichever way you want.

open a save from any game [eff1gy](https://github.com/graypfroot/eff1gy) reads, drag pokemon into arca, open another save, drag them back out. any direction works, emerald into platinum or scarlet into red, as long as the game has that species.

## download

| | |
|-|-|
| windows | [Arca-Setup.exe](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-Setup.exe) |
| mac (intel and apple silicon) | [Arca-mac.dmg](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-mac.dmg) |
| ubuntu, debian, mint, pop!_os | [Arca-ubuntu.deb](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-ubuntu.deb) |
| any other linux | [Arca-linux.AppImage](https://github.com/graypfroot/eff1gy-arca/releases/latest/download/Arca-linux.AppImage) |

windows and linux update themselves, arca shows a restart button when a new one's ready. mac just tells you there's a new version and links you here. to check right now, it's in about at the top. the mac app isn't signed by apple, so the first time, right-click it and pick open.

> **Not for competitive play.** Eff1gy does not approve of cheating in competitive games. Do not use genned pokemon in competitive play.

## what it does

- open saves from files, your emulators, or straight off your 3ds and switch through [eff1gy link](https://github.com/graypfroot/eff1gy/wiki/Eff1gy-Link)
- 100 boxes, 3,000 pokemon, with search and a box overview
- party pokemon, whole boxes at once, and eggs. eggs only go back into the same kind of game they came from
- everything in arca gets run through eff1gy's legality checker for the game it came from, and gets a dot if something's off
- in eff1gy, right-click a pokemon and send to arca. in arca, edit in eff1gy opens the save you have open
- keeps each pokemon's original data, so putting one back into the same kind of game is exact
- moving one to another generation brings over whatever that game has (moves, item, ball, ability, nature, shininess) and tells you what got left behind
- the bank lives on your pc and keeps the last 30 versions as backups
- a pokemon you take out stays in the bank file until the save it went into is written, so closing early never loses one

## cloud backup

hit cloud and turn it on. arca gives you a 24-character account number and that's your whole login. no email, no password, nothing about you.

on a second pc, type the same number and arca keeps both in sync. it grabs the newer bank on its own and only asks when both changed.

- the number never leaves your pc. arca turns it into a login key and the server only keeps a scrambled version of that
- the server only takes real arca banks. every pokemon gets opened with eff1gy's own code and checked before anything's stored, so nothing that isn't pokemon gets in
- banks are locked on disk with a key only your number can make
- lose the number and the cloud copy is gone for good. the bank on your pc is still fine
- when [bytte](https://github.com/graypfroot/eff1gy-bytte) trades with your bank, the server also keeps the last 200 trade receipts next to it. they're just random ids, so bytte can ask whether an upload landed when the connection dropped
- the same server passes eff1gy link sessions along when someone edits their 3ds from a phone. those are sealed between the phone and the 3ds, and only kept in memory while the session lasts
- the server keeps daily totals, like how many link sessions, new accounts, trades and friend requests there were that day. just the numbers, nothing about who, from where, or what was in them

## samle friends

the same server holds [samle](https://github.com/graypfroot/eff1gy-samle)'s friend profiles. a name, a trainer picture, a few things picked from lists, a dex summary and who's friends with who. no saves, no pokemon, and only people someone accepted ever see a profile. it all lives in `server/samle-friends.mjs`.

## the other apps

- [eff1gy](https://github.com/graypfroot/eff1gy) is the save editor all of this is built on
- [eff1gy bytte](https://github.com/graypfroot/eff1gy-bytte) trades. two saves, a save and your arca bank, or you and a friend over the internet. it uses the same cloud, so a trade with your bank shows up in arca
- [eff1gy samle](https://github.com/graypfroot/eff1gy-samle) shows your whole living dex across every save and your arca bank, and how to get the rest

## running it

```
git clone --recursive https://github.com/graypfroot/eff1gy-arca
cd eff1gy-arca
npm install
npm run dev
```

that opens it in the browser. for the desktop app, leave that running and run `npm run app:dev` next to it.

the save code comes straight from eff1gy (it's a submodule), so both read saves the exact same way.

## credits

the banker on arca's icon is from bob's burgers, © fox. fan project, nothing here is for sale.

gpl-3.0, same as eff1gy.
