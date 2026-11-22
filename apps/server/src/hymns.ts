import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Public domain hymn texts used to give a new song library a starting point.
 * Every text here was published before 1929 and its author died long ago,
 * so it is in the public domain. Tunes are not included.
 */
interface Hymn {
  title: string;
  author: string;
  verses: string[];
  chorus?: string;
}

export const PUBLIC_DOMAIN_HYMNS: Hymn[] = [
  {
    title: 'Amazing Grace',
    author: 'John Newton (1779)',
    verses: [
      "Amazing grace! How sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found;\nWas blind, but now I see.",
      "'Twas grace that taught my heart to fear,\nAnd grace my fears relieved;\nHow precious did that grace appear\nThe hour I first believed!",
      'Through many dangers, toils, and snares,\nI have already come;\n\'Tis grace hath brought me safe thus far,\nAnd grace will lead me home.',
      'The Lord has promised good to me,\nHis word my hope secures;\nHe will my shield and portion be\nAs long as life endures.',
      "When we've been there ten thousand years,\nBright shining as the sun,\nWe've no less days to sing God's praise\nThan when we'd first begun.",
    ],
  },
  {
    title: 'Holy, Holy, Holy',
    author: 'Reginald Heber (1826)',
    verses: [
      'Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;\nHoly, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!',
      'Holy, holy, holy! All the saints adore Thee,\nCasting down their golden crowns around the glassy sea;\nCherubim and seraphim falling down before Thee,\nWho wert, and art, and evermore shalt be.',
      'Holy, holy, holy! Though the darkness hide Thee,\nThough the eye of sinful man Thy glory may not see;\nOnly Thou art holy; there is none beside Thee,\nPerfect in power, in love, and purity.',
      'Holy, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name, in earth, and sky, and sea;\nHoly, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!',
    ],
  },
  {
    title: 'It Is Well with My Soul',
    author: 'Horatio G. Spafford (1873)',
    verses: [
      'When peace, like a river, attendeth my way,\nWhen sorrows like sea billows roll;\nWhatever my lot, Thou hast taught me to say,\nIt is well, it is well with my soul.',
      'Though Satan should buffet, though trials should come,\nLet this blest assurance control,\nThat Christ has regarded my helpless estate,\nAnd hath shed His own blood for my soul.',
      'My sin, oh, the bliss of this glorious thought!\nMy sin, not in part but the whole,\nIs nailed to the cross, and I bear it no more,\nPraise the Lord, praise the Lord, O my soul!',
      'And, Lord, haste the day when my faith shall be sight,\nThe clouds be rolled back as a scroll;\nThe trump shall resound, and the Lord shall descend,\nEven so, it is well with my soul.',
    ],
    chorus: 'It is well with my soul,\nIt is well, it is well with my soul.',
  },
  {
    title: 'Be Thou My Vision',
    author: 'Irish hymn, translated by Mary E. Byrne (1905), versified by Eleanor H. Hull (1912)',
    verses: [
      'Be Thou my Vision, O Lord of my heart;\nNaught be all else to me, save that Thou art;\nThou my best Thought, by day or by night,\nWaking or sleeping, Thy presence my light.',
      'Be Thou my Wisdom, and Thou my true Word;\nI ever with Thee and Thou with me, Lord;\nThou my great Father, I Thy true son;\nThou in me dwelling, and I with Thee one.',
      "Riches I heed not, nor man's empty praise,\nThou mine Inheritance, now and always;\nThou and Thou only, first in my heart,\nHigh King of Heaven, my Treasure Thou art.",
      "High King of Heaven, my victory won,\nMay I reach Heaven's joys, O bright Heaven's Sun!\nHeart of my own heart, whatever befall,\nStill be my Vision, O Ruler of all.",
    ],
  },
  {
    title: 'A Mighty Fortress Is Our God',
    author: 'Martin Luther (1529), translated by Frederick H. Hedge (1853)',
    verses: [
      'A mighty fortress is our God,\nA bulwark never failing;\nOur helper He, amid the flood\nOf mortal ills prevailing.\nFor still our ancient foe doth seek to work us woe;\nHis craft and power are great,\nAnd, armed with cruel hate,\nOn earth is not his equal.',
      "Did we in our own strength confide,\nOur striving would be losing;\nWere not the right Man on our side,\nThe Man of God's own choosing.\nDost ask who that may be? Christ Jesus, it is He;\nLord Sabaoth His name,\nFrom age to age the same,\nAnd He must win the battle.",
      'And though this world, with devils filled,\nShould threaten to undo us,\nWe will not fear, for God hath willed\nHis truth to triumph through us.\nThe Prince of Darkness grim, we tremble not for him;\nHis rage we can endure,\nFor lo, his doom is sure;\nOne little word shall fell him.',
      "That word above all earthly powers,\nNo thanks to them, abideth;\nThe Spirit and the gifts are ours\nThrough Him who with us sideth.\nLet goods and kindred go, this mortal life also;\nThe body they may kill:\nGod's truth abideth still;\nHis kingdom is forever.",
    ],
  },
  {
    title: 'Rock of Ages',
    author: 'Augustus M. Toplady (1776)',
    verses: [
      'Rock of Ages, cleft for me,\nLet me hide myself in Thee;\nLet the water and the blood,\nFrom Thy wounded side which flowed,\nBe of sin the double cure;\nSave from wrath and make me pure.',
      "Not the labors of my hands\nCan fulfill Thy law's demands;\nCould my zeal no respite know,\nCould my tears forever flow,\nAll for sin could not atone;\nThou must save, and Thou alone.",
      'Nothing in my hand I bring,\nSimply to Thy cross I cling;\nNaked, come to Thee for dress;\nHelpless, look to Thee for grace;\nFoul, I to the fountain fly;\nWash me, Savior, or I die.',
      'While I draw this fleeting breath,\nWhen mine eyes shall close in death,\nWhen I soar to worlds unknown,\nSee Thee on Thy judgment throne,\nRock of Ages, cleft for me,\nLet me hide myself in Thee.',
    ],
  },
  {
    title: 'Joyful, Joyful, We Adore Thee',
    author: 'Henry van Dyke (1907)',
    verses: [
      'Joyful, joyful, we adore Thee,\nGod of glory, Lord of love;\nHearts unfold like flowers before Thee,\nOpening to the sun above.\nMelt the clouds of sin and sadness;\nDrive the dark of doubt away;\nGiver of immortal gladness,\nFill us with the light of day!',
      'All Thy works with joy surround Thee,\nEarth and heaven reflect Thy rays,\nStars and angels sing around Thee,\nCenter of unbroken praise.\nField and forest, vale and mountain,\nFlowery meadow, flashing sea,\nSinging bird and flowing fountain\nCall us to rejoice in Thee.',
      'Thou art giving and forgiving,\nEver blessing, ever blest,\nWellspring of the joy of living,\nOcean depth of happy rest!\nThou our Father, Christ our Brother,\nAll who live in love are Thine;\nTeach us how to love each other,\nLift us to the joy divine.',
      "Mortals, join the happy chorus,\nWhich the morning stars began;\nFather love is reigning o'er us,\nBrother love binds man to man.\nEver singing, march we onward,\nVictors in the midst of strife;\nJoyful music leads us sunward\nIn the triumph song of life.",
    ],
  },
  {
    title: 'Blessed Assurance',
    author: 'Fanny J. Crosby (1873)',
    verses: [
      'Blessed assurance, Jesus is mine!\nOh, what a foretaste of glory divine!\nHeir of salvation, purchase of God,\nBorn of His Spirit, washed in His blood.',
      'Perfect submission, perfect delight,\nVisions of rapture now burst on my sight;\nAngels descending bring from above\nEchoes of mercy, whispers of love.',
      'Perfect submission, all is at rest;\nI in my Savior am happy and blest,\nWatching and waiting, looking above,\nFilled with His goodness, lost in His love.',
    ],
    chorus:
      'This is my story, this is my song,\nPraising my Savior all the day long;\nThis is my story, this is my song,\nPraising my Savior all the day long.',
  },
  {
    title: "All Hail the Power of Jesus' Name",
    author: 'Edward Perronet (1779), altered by John Rippon (1787)',
    verses: [
      "All hail the power of Jesus' name!\nLet angels prostrate fall;\nBring forth the royal diadem,\nAnd crown Him Lord of all.\nBring forth the royal diadem,\nAnd crown Him Lord of all.",
      "Ye chosen seed of Israel's race,\nYe ransomed from the fall,\nHail Him who saves you by His grace,\nAnd crown Him Lord of all.\nHail Him who saves you by His grace,\nAnd crown Him Lord of all.",
      'Let every kindred, every tribe,\nOn this terrestrial ball,\nTo Him all majesty ascribe,\nAnd crown Him Lord of all.\nTo Him all majesty ascribe,\nAnd crown Him Lord of all.',
      "O that with yonder sacred throng\nWe at His feet may fall!\nWe'll join the everlasting song,\nAnd crown Him Lord of all.\nWe'll join the everlasting song,\nAnd crown Him Lord of all.",
    ],
  },
  {
    title: 'What a Friend We Have in Jesus',
    author: 'Joseph M. Scriven (1855)',
    verses: [
      'What a friend we have in Jesus,\nAll our sins and griefs to bear!\nWhat a privilege to carry\nEverything to God in prayer!\nO what peace we often forfeit,\nO what needless pain we bear,\nAll because we do not carry\nEverything to God in prayer!',
      'Have we trials and temptations?\nIs there trouble anywhere?\nWe should never be discouraged;\nTake it to the Lord in prayer.\nCan we find a friend so faithful\nWho will all our sorrows share?\nJesus knows our every weakness;\nTake it to the Lord in prayer.',
      "Are we weak and heavy laden,\nCumbered with a load of care?\nPrecious Savior, still our refuge;\nTake it to the Lord in prayer.\nDo thy friends despise, forsake thee?\nTake it to the Lord in prayer!\nIn His arms He'll take and shield thee;\nThou wilt find a solace there.",
    ],
  },
  {
    title: 'Crown Him with Many Crowns',
    author: 'Matthew Bridges (1851) and Godfrey Thring (1874)',
    verses: [
      'Crown Him with many crowns,\nThe Lamb upon His throne;\nHark! how the heavenly anthem drowns\nAll music but its own.\nAwake, my soul, and sing\nOf Him who died for thee,\nAnd hail Him as thy matchless King\nThrough all eternity.',
      "Crown Him the Lord of life,\nWho triumphed o'er the grave,\nAnd rose victorious in the strife\nFor those He came to save.\nHis glories now we sing,\nWho died, and rose on high,\nWho died eternal life to bring,\nAnd lives that death may die.",
      'Crown Him the Lord of love;\nBehold His hands and side,\nRich wounds, yet visible above,\nIn beauty glorified.\nNo angel in the sky\nCan fully bear that sight,\nBut downward bends his burning eye\nAt mysteries so bright.',
      'Crown Him the Lord of years,\nThe Potentate of time,\nCreator of the rolling spheres,\nIneffably sublime.\nAll hail, Redeemer, hail!\nFor Thou hast died for me;\nThy praise shall never, never fail\nThroughout eternity.',
    ],
  },
];

const SEED_KEY = 'seed.publicDomainHymns';

/**
 * Adds the public domain hymns once per database. Songs whose title is already
 * in the library are skipped, and a hymn someone later deletes is not re-added.
 */
export function seedPublicDomainHymns(
  db: DatabaseSync,
  settings: { get: (key: string, fallback: string) => string; set: (key: string, value: string) => void },
): number {
  if (settings.get(SEED_KEY, '') === 'done') return 0;
  const existing = new Set(
    (db.prepare('SELECT title FROM songs').all() as Array<{ title: string }>).map((row) => normalizeTitle(row.title)),
  );
  const insert = db.prepare(
    `INSERT INTO songs (id, title, author, ccli, copyright, song_key, tempo, sections, arrangement, created_at, updated_at)
     VALUES (?, ?, ?, '', 'Public domain', '', '', ?, ?, ?, ?)`,
  );
  let added = 0;
  const now = new Date().toISOString();
  for (const hymn of PUBLIC_DOMAIN_HYMNS) {
    if (existing.has(normalizeTitle(hymn.title))) continue;
    const verses = hymn.verses.map((text, index) => ({
      id: randomUUID(),
      label: `Verse ${index + 1}`,
      text,
      chords: '',
    }));
    const chorus = hymn.chorus ? { id: randomUUID(), label: 'Chorus', text: hymn.chorus, chords: '' } : null;
    const sections = chorus ? [...verses, chorus] : verses;
    // With a chorus, sing it after every verse; otherwise use the natural order.
    const arrangement = chorus ? verses.flatMap((verse) => [verse.id, chorus.id]) : [];
    insert.run(randomUUID(), hymn.title, hymn.author, JSON.stringify(sections), JSON.stringify(arrangement), now, now);
    added += 1;
  }
  settings.set(SEED_KEY, 'done');
  return added;
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
