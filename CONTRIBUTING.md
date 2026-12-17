# Contributing

The most useful thing you can send is a good bug report. [Open an issue](https://github.com/graypfroot/eff1gy-arca/issues/new/choose), say which game and what you did. Never post your Arca number or your bank file, anyone with the number can get into your cloud bank. Attaching a save helps, but it has your trainer name and ID in it, so only if you're ok with that.

Something wrong with how a save gets read, or a legal Pokémon getting flagged? That code lives in Eff1gy, so it goes [over there](https://github.com/graypfroot/eff1gy/issues/new/choose).

## Code

```
git clone --recursive https://github.com/graypfroot/eff1gy-arca
cd eff1gy-arca
npm install
npm run dev
npm test
```

- Small pull requests are easier to say yes to. For something big, open an issue first so you don't do it for nothing.
- `npm test` and `npm run typecheck` have to pass.
- Losing someone's Pokémon is the worst thing Arca could do. Anything that touches the bank, moving or the cloud needs a test that breaks it halfway.
- Changes to `eff1gy/` belong in the Eff1gy repo, it's only a submodule here.

## What won't get merged

- code or data copied from another save editor or bank
- anything that talks to Nintendo's servers, or helps someone get around a ban
- ROMs, game dumps, console keys, or code that decrypts games
- ads, tracking, asking for a name or email, or anything you have to pay for

## License

Arca is GPLv3, and so is whatever you add to it.
