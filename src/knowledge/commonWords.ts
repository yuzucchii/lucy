import { normalize, STOPWORDS } from '../search/text';

/**
 * Words in which people of other languages wrap a question. Those by which an English speaker may name something are left
 * out, such as the German "die" and "war", the Dutch "door" and "hoe", the Spanish "con" and "sin" or the French "aux".
 */
const ELSEWHERE: ReadonlySet<string> = new Set(
  normalize(
    // German
    'der das dem des ein eine einen einem einer eines und oder aber ist sind waren wird werden wurde haben habe ' +
      'kann kannst können könnt darf muss müssen soll sollen wer wie wo wann warum wieso welche welcher welches welchen ' +
      'wen wem ich du er sie es wir ihr mich dich uns euch mein meine dein deine unser unsere sich nicht kein keine ' +
      'für mit von vom zu zum zur im auf aus bei beim nach vor über um als auch noch nur schon mal bitte gibt hier ' +
      // French
      'le la les un une des du et ou est sont être avons avez ont peut peux pouvez dois doit faut qui que quoi quel ' +
      'quelle quels quelles quand comment pourquoi où je tu il elle nous vous ils elles ma mes ta tes notre ' +
      'votre leur ce cet cette ces ne pas dans avec chez sur c l j n qu ' +
      // Spanish and Portuguese
      'el los las una unos unas y o es está están ser tiene tengo puedo puede podemos quién qué cuál cuándo ' +
      'cómo dónde por del al yo nosotros mi mis tu tus su se nos lo este esta esto ese esa ' +
      'um uma e é são tem tenho posso pode quem qual quando como onde porque em no na nos do da das ao com ' +
      'você nós meu minha seu sua isto isso ' +
      // Italian
      'il gli di che chi cosa quale perché sono è ho hai ha abbiamo posso può devo si non per nel nella ' +
      'della dello dei delle mio mia questo questa ' +
      // Dutch
      'het een en zijn heb heeft hebben kan kunnen moet moeten wie wat waar wanneer waarom welk welke ik jij je ' +
      'wij ze mijn jouw onze niet geen voor met naar bij aan uit ook nog ' +
      // Chinese and Japanese
      '的 是 在 了 吗 呢 我 你 我们 你们 他们 什么 怎么 哪里 哪儿 谁 什么时候 有 和 请 请问 何 誰 です ます でした ました ください どこ いつ だれ なに ありますか',
  ).split(' '),
);

/**
 * What a server names notes after, though a question to the bot has these words whatever it is about: its own parts, and
 * names that look like such a word, such as the "IT" in "IT support" and the "US" in "US raid".
 */
const NAMES: ReadonlySet<string> = new Set(
  'bot channel chat exact found it message messages post quote search server show time us'.split(' '),
);

/** One or two hiragana are an ending or a particle, such as the ones for "of", "at" and "is". */
const PARTICLE = /^\p{Script=Hiragana}{1,2}$/u;

/**
 * Says whether a word tells nothing about what somebody asks for.
 *
 * @param word A word as `tokenize` gives it.
 * @returns Whether it is one of those that hold a sentence together.
 */
export function isCommon(word: string): boolean {
  return STOPWORDS.has(word) || ELSEWHERE.has(word) || PARTICLE.test(word);
}

/**
 * Says whether a common word still tells something when the title of a note has it: a server may name a note with any
 * word. What else holds an English sentence together never does, because nearly every question has some of it.
 *
 * @param word A common word.
 * @returns Whether a question that has it may mean that note.
 */
export function canName(word: string): boolean {
  return NAMES.has(word) || (ELSEWHERE.has(word) && !STOPWORDS.has(word));
}
