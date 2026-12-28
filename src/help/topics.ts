import type { Actor } from '../access';
import type { HelpServices, Topic } from './topic';

/** Whether the bot can start Malachite's agents and look at them. */
const hasAgents = ({ gate }: HelpServices): boolean => gate.isSetUp('malachite');
/** Whether the bot has Malachite's command line, which pushing takes as well. */
const hasCommandLine = ({ gate }: HelpServices): boolean => gate.isSetUp('cli');
/** Whether the bot can run commands on its computer, which takes no Malachite. */
const hasShell = ({ gate }: HelpServices): boolean => gate.isSetUp('shell');

/** What the owner is told of something that a Malachite agent does not do. */
const notByAgent = (ask: string): string =>
  `Your Malachite agent answers what you write to me and does not do this. ${ask} with \`quick:True\` asks me.`;

/**
 * Everything the bot does for people, in the order in which they need it. Every command, part of a command and entry of
 * a menu is in exactly one topic, and takes what its topic takes.
 */
export const TOPICS: readonly Topic[] = [
  {
    id: 'asking',
    emoji: '💬',
    title: 'Asking me',
    takes: 'chat',
    brings: 'Ask me anything. I know what was said in the channels you can read.',
    examples: [
      'When do we meet on Friday?',
      'Explain a VPN to me as if I were five.',
      'Write a short invitation to our game night.',
    ],
    details: (): string[] => [
      'Mention me, or reply to one of my messages. In `#lucy`, if this server has it, just write.',
      '**Stop** ends an answer while I write it. **Try again** stands under a reply that failed, when that can help.',
    ],
    byAgent: (ask: string): string =>
      `Your Malachite agent answers what you write to me. It knows nothing of what others wrote. ${ask} with \`quick:True\` asks me.`,
    commands: [
      {
        name: 'ask',
        does: 'asks in any channel. `think:True` takes longer, `private:True` shows the answer only to you',
      },
      { name: 'help', does: 'shows all of this again' },
    ],
  },
  {
    id: 'files',
    emoji: '📎',
    title: 'Pictures and files',
    takes: 'files',
    brings: 'Send something along with your question, and I look at it.',
    examples: ['What is wrong in this screenshot?', 'Sum up this log.', 'Which plant is this?'],
    details: ({ voice }: HelpServices): string[] => [
      'Send it with your question, or reply to a message that has it. In `/ask`, it goes into `file`.',
      'I read pictures and text files such as notes, logs, CSV and code. PDF and Word files and videos I cannot read.',
      ...(voice
        ? ['Voice messages work too: record one in `#lucy` or as a reply to me, and what you say is your question.']
        : []),
    ],
    byAgent: (): string =>
      'Your Malachite agent answers what you write to me. It is told where your files are and looks at them itself.',
    commands: [],
  },
  {
    id: 'finding',
    emoji: '🔎',
    title: 'Finding what was said',
    takes: 'chat',
    brings: 'I look through the messages you can read, even if you forgot the exact words.',
    examples: [
      'What was the wifi password again?',
      'What did Sam say about the trip last week?',
      'Show me what we wrote about the logo since Monday.',
    ],
    details: (): string[] => ['Names, channels and times such as `yesterday` or `24 december` narrow it down.'],
    byAgent: notByAgent,
    commands: [],
  },
  {
    id: 'web',
    emoji: '🌐',
    title: 'Looking things up on the web',
    takes: 'web',
    isThere: ({ ownTools }: HelpServices): boolean => ownTools.web.length > 0,
    brings: 'I look up what is new or what I am not sure of, and name my sources.',
    examples: [
      'What is the latest version of Node?',
      'Will it rain in Berlin tomorrow?',
      'What does nodejs.org/en/about say about releases?',
    ],
    details: (): string[] => ['I decide by myself when to look. Say "look it up" to make sure.'],
    byAgent: notByAgent,
    commands: [],
  },
  {
    id: 'reminders',
    emoji: '⏰',
    title: 'Reminders',
    takes: 'reminders',
    brings: 'Tell me what to remind you of and when, and I ping you then.',
    examples: [
      'Remind me tomorrow at 9 to call mum.',
      'Remind me in 20 minutes to look at the oven.',
      'Which reminders do I have?',
    ],
    byAgent: notByAgent,
    commands: [
      { name: 'remind me', does: 'sets one, also one that comes every day, week or month' },
      { name: 'remind list', does: 'shows yours and removes those you pick' },
      { name: 'remind zone', does: 'tells me where you live, so that 9:00 is your 9:00' },
    ],
    onMessages: [{ name: 'Remind me', does: 'brings that message back to you later' }],
  },
  {
    id: 'catching-up',
    emoji: '📰',
    title: 'Catching up',
    takes: 'chat',
    brings: 'I sum up what you missed, and explain or translate a message. Only you see it.',
    examples: ['/catchup', '/catchup since:yesterday', '/catchup channel:everywhere'],
    commands: [{ name: 'catchup', does: 'sums up this channel since you last wrote in it, or as far back as you say' }],
    onMessages: [
      { name: 'Ask about this', does: 'explains the message, or answers your question about it' },
      { name: 'Summarize from here', does: 'sums up everything from that message to now' },
      { name: 'Translate', does: 'puts it into the language you have set in Discord' },
    ],
  },
  {
    id: 'notes',
    emoji: '📌',
    title: 'What I know about this server',
    takes: 'chat',
    brings: 'I answer from the notes that people here have saved for everyone.',
    examples: ['How do I join the game server?', 'Who do I ask about parking?', 'When is the clubhouse open?'],
    byAgent: notByAgent,
    commands: [
      { name: 'know list', does: 'shows all notes' },
      { name: 'know show', does: 'shows one, with `share:True` to everyone in the channel' },
    ],
  },
  {
    id: 'teaching',
    emoji: '✏️',
    title: 'Teaching me about this server',
    takes: 'knowledge',
    brings: 'Save a fact once, and I answer everyone from it.',
    examples: [
      'Wifi password: it is on the fridge in the clubhouse',
      'Game server: play.example.com, version 1.21',
      'Parking: behind the house, Kim has the code for the gate',
    ],
    details: (): string[] => [
      'Everyone who may use me can read the notes, so put no secrets into them.',
      'I never save a note because somebody asks me to in the chat. It takes one of these:',
    ],
    commands: [
      { name: 'know add', does: 'opens a form for a new note' },
      { name: 'know edit', does: 'changes one' },
      { name: 'know remove', does: 'removes one' },
    ],
    onMessages: [{ name: 'Save as note', does: 'makes a note of that message' }],
  },
  {
    id: 'your-data',
    emoji: '👤',
    title: 'Your data',
    takes: 'chat',
    brings: 'See what I keep about you and delete it, and see how much you have asked.',
    examples: ['/profile view', '/profile delete what:everything', '/usage'],
    details: ({ profilesOn }: HelpServices): string[] =>
      profilesOn
        ? ['I note what people tell about themselves in the chat, such as a hobby, so that my answers fit them.']
        : [],
    commands: [
      { name: 'profile view', does: 'shows what I keep about you' },
      {
        name: 'profile delete',
        does: 'deletes what I have noted, and I note nothing from then on. With `what:everything` your messages, reminders and time zone go too',
      },
      { name: 'usage', does: 'shows your questions of today, your limit and what you may do' },
    ],
  },
  {
    id: 'agents',
    emoji: '👷',
    title: 'What the agents are doing',
    takes: 'status',
    isThere: hasAgents,
    brings: 'See how far the Malachite agents are that were started from here.',
    examples: ['/agents', '/agents name:shop-login', 'What are the agents working on?'],
    commands: [{ name: 'agents', does: 'lists them. With `name` you read the whole result of one' }],
  },
  {
    id: 'work',
    emoji: '🚀',
    title: 'Giving work to agents',
    takes: 'agents',
    isThere: hasAgents,
    brings: "Have a Malachite agent build, fix or look into something on the owner's computer.",
    examples: [
      '/spawn task:Fix the login test that fails in the shop project',
      '/spawn task:Find out why the build of the shop takes ten minutes',
    ],
    details: (): string[] => ['Nothing starts before you press the button on the card that comes next.'],
    commands: [{ name: 'spawn', does: 'starts an agent with a task' }],
  },
  {
    id: 'people',
    emoji: '🔑',
    title: 'Who may use me',
    takes: 'owner',
    brings: 'Let people and roles in, say what they may do, and keep others out.',
    examples: [
      '/access add who:@Sam level:member',
      '/access add who:@Sam level:member for:7 days questions:10',
      '/access block who:@Sam for:1 day',
    ],
    details: (): string[] => [
      'A change counts at once. Whoever is not let in gets no answer: only `/profile` is open to everyone.',
    ],
    commands: [
      { name: 'access add', does: 'lets a person or a role in' },
      { name: 'access edit', does: 'opens a panel to change what they may do' },
      { name: 'access remove', does: 'takes away what somebody was given, or lifts their block' },
      { name: 'access block', does: 'keeps a person out, whatever roles they have' },
      { name: 'access list', does: 'shows who may use me and who is blocked' },
      { name: 'access check', does: 'says why somebody may or may not do something' },
      { name: 'access log', does: 'shows what was allowed and what was done' },
    ],
    onPeople: [{ name: 'Manage access', does: 'opens the same panel' }],
  },
  {
    id: 'personality',
    emoji: '🎭',
    title: 'My personality',
    takes: 'owner',
    brings: 'Choose how I talk, or write it yourself.',
    examples: ['/soul presets', '/soul edit'],
    details: (): string[] => ['It counts from my next answer on, for everyone I answer.'],
    commands: [
      { name: 'soul presets', does: 'lets you look at ready-made characters and pick one' },
      { name: 'soul view', does: 'shows the text in use' },
      { name: 'soul edit', does: 'opens it in a form' },
      { name: 'soul undo', does: 'takes the last change back' },
      { name: 'soul reset', does: 'goes back to the one I came with' },
    ],
  },
  {
    id: 'computer',
    emoji: '🖥️',
    title: 'Doing something on your computer',
    takes: 'owner',
    isThere: hasShell,
    brings: 'Tell me what you want to know or have done on the computer I run on.',
    examples: ['How full is the disk?', 'Run the tests in ~/code/shop.', 'What is using port 3000?'],
    details: (): string[] => ['I show you each command first. It runs when you press **Run**, and never before.'],
    byAgent: (): string => 'Your Malachite agent answers what you write to me. It works on your computer itself.',
    commands: [],
  },
  {
    id: 'agent-channels',
    emoji: '📞',
    title: 'Talking to agents',
    takes: 'owner',
    isThere: hasAgents,
    brings: 'Each Malachite agent started from here gets a private channel, in which you write to it.',
    examples: ['/spawned', 'How far are you?', 'Please add a test for that as well.'],
    details: (): string[] => ['In its channel you just write. Its replies show up there.'],
    commands: [{ name: 'spawned', does: 'makes the channels that are missing' }],
  },
  {
    id: 'malachite',
    emoji: '🛠️',
    title: 'Malachite',
    takes: 'owner',
    isThere: hasCommandLine,
    brings: 'Use Malachite on your computer from here.',
    examples: ['/mlc command:agent status', '/push project:shop', '/mlc command:agent stop shop-login'],
    details: ({ replyAgent }: HelpServices): string[] => [
      'Commands you type run as typed. What I propose myself waits until you press the button on its card.',
      ...(replyAgent
        ? ['Your agent answers what you write to me. When it needs your approval, you get **Allow once** and **Deny**.']
        : []),
    ],
    commands: [
      { name: 'mlc', does: "runs a command of Malachite's command line" },
      { name: 'push', does: 'pushes a project to its git remote, once you have confirmed it' },
    ],
  },
  {
    id: 'setting-up',
    emoji: '⚙️',
    title: 'Setting me up',
    takes: 'owner',
    brings: 'Give me a channel of my own, and see whether everything is all right.',
    examples: ['/init', '/status', 'npm run setup -- --check'],
    details: (): string[] => [
      'The last one is for a terminal in my folder on your computer, when I do not even start. It says what is wrong and how to fix it.',
    ],
    commands: [
      { name: 'init', does: 'makes `#lucy`, where I answer without a mention everyone who may use me' },
      { name: 'status', does: 'shows how I stand, and what to do where something is wrong' },
    ],
  },
];

/**
 * Says whether somebody may use what a topic is about.
 *
 * @param topic The topic.
 * @param access Who may do what.
 * @param actor The person, with their roles of that moment.
 * @returns The reason why not, or undefined when they may.
 */
export function topicRefusal(
  { takes }: Topic,
  { access }: Pick<HelpServices, 'access'>,
  actor: Actor,
): string | undefined {
  return takes === 'owner' ? access.ownerRefusal(actor.id) : access.refusal(actor, takes);
}

/**
 * Gives the topics somebody is shown: what is there, and what they may use at this moment.
 *
 * @param services What is switched on, and who may do what.
 * @param actor The person, with their roles of that moment.
 * @returns The topics, in their order.
 */
export function topicsFor(services: HelpServices, actor: Actor): Topic[] {
  return TOPICS.filter(
    (topic: Topic): boolean =>
      (topic.isThere?.(services) ?? true) && topicRefusal(topic, services, actor) === undefined,
  );
}
