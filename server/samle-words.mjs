const LEET = { 0: "o", 1: "i", 2: "z", 3: "e", 4: "a", 5: "s", 6: "g", 7: "t", 8: "b", 9: "g", "@": "a", $: "s", "!": "i", "|": "i", "+": "t" };

const plain = (s) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[0-9@$!|+]/g, (c) => LEET[c]).replace(/[^a-z]/g, "");
const squash = (s) => s.replace(/(.)\1+/g, "$1");
const twice = (s) => s.replace(/(.)\1{2,}/g, "$1$1");

// bad anywhere in a name. kkk turned every name with a k in it into a slur for a bit lol
const ANYWHERE = [
  "nigger", "nigga", "faggot", "fagot", "kike", "chink", "wetback", "tranny", "retard", "beaner", "raghead", "towelhead",
  "fuck", "shit", "cunt", "cock", "dick", "pussy", "penis", "vagina", "boob", "tits", "titty", "porn", "rapist", "pedo", "molest", "incest",
  "nazi", "hitler", "whore", "slut", "hentai", "nude", "naked", "jizz", "dildo", "orgasm", "horny", "milf", "blowjob", "handjob", "killyourself", "suicide",
  "pendejo", "maricon", "mierda", "chinga",
];
// only bad as a whole word, since they hide inside normal names
const ALONE = [
  "ass", "fag", "nig", "niga", "niger", "tit", "hoe", "die", "kill", "hate", "bitch", "bastard", "damn", "hell", "crap", "piss", "twat", "wank", "prick", "skank", "scum",
  "fuk", "fck", "sex", "cum", "kys", "kkk", "anal", "anus", "rape", "isis", "heil", "spic", "gook", "coon", "paki", "puta", "puto", "verga", "pinga", "sexy",
];
const NOT_BAD = ["cockatiel", "cocktail", "peacock", "hancock", "babcock", "hitchcock", "dickens", "benedick", "scunthorpe", "therapist", "shitake", "shiitake", "titsworth"];

export function badName(name) {
  const words = name.split(/[\s._'-]+/).map(plain).filter(Boolean);
  const all = NOT_BAD.reduce((s, w) => s.split(w).join(" "), words.join(""));
  // fuuuuck still counts, but squashing doubles in the list itself would turn boob into bob
  const hit = (text, w) => twice(text).includes(w) || (squash(w) === w && squash(text).includes(w));
  if (ANYWHERE.some((w) => hit(all, w))) return true;
  const singles = words.every((w) => w.length === 1) ? [words.join("")] : [];
  return [...words, ...singles].some((w) => ALONE.some((b) => [b, `${b}s`, `${b}er`].some((x) => w === x || twice(w) === x || (squash(x) === x && squash(w) === x))));
}
