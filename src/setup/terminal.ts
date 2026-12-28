import { createInterface } from 'node:readline';
import { PassThrough, type Readable, Writable } from 'node:stream';
import { Refusal } from '../refusal';

/** What Ctrl+C sends while the terminal hands over every key as it is. */
const CTRL_C = '\x03';

/** The person ended the setup before anything was written. */
export class SetupStopped extends Refusal {
  /** Says that all is as it was. */
  constructor() {
    super('Stopped. Nothing was changed.');
  }
}

/** Where the answers are typed: `process.stdin`, or a stand-in for it. */
export interface TerminalInput extends Readable {
  /** Whether somebody can type there. */
  isTTY?: boolean;
  /** Switches the terminal's own echo and line editing off and on. */
  setRawMode?: (on: boolean) => unknown;
}

/**
 * Asks questions in a terminal. From {@link Terminal.open} to {@link Terminal.close} the terminal itself echoes
 * nothing: what is typed shows only while a question that may be seen waits for it. So a key that is pasted while
 * something is being looked up never shows; what comes while nothing is asked is dropped.
 */
export class Terminal {
  /** Ends the setup, whatever it is doing. */
  private readonly stopping = new AbortController();
  /** Takes the keys of the question that waits for an answer. */
  private keys: PassThrough | undefined;

  /**
   * @param input Where the answers come from.
   * @param output Where everything is written.
   */
  constructor(
    /** Where the answers come from. */
    private readonly input: TerminalInput,
    /** Where everything is written. */
    private readonly output: Writable,
  ) {}

  /** @returns The signal that the person pressed Ctrl+C or closed the input, for requests that are under way. */
  get stopped(): AbortSignal {
    return this.stopping.signal;
  }

  /** Takes the terminal over. */
  open(): void {
    this.input.setRawMode?.(true);
    this.input.on('data', this.take);
    this.input.once('end', this.stop);
  }

  /** Gives the terminal back as it was. */
  close(): void {
    this.input.off('data', this.take);
    this.input.off('end', this.stop);
    this.input.setRawMode?.(false);
    this.input.pause();
  }

  /**
   * Writes lines.
   *
   * @param lines The lines, without their ends.
   */
  say(...lines: string[]): void {
    for (const line of lines) this.output.write(`${line}\n`);
  }

  /**
   * Asks for one line, which shows as it is typed.
   *
   * @param question The question, on one line.
   * @returns The answer without surrounding white space. Rejects with {@link SetupStopped} on Ctrl+C.
   */
  ask(question: string): Promise<string> {
    return this.read(question, this.output);
  }

  /**
   * Asks for one line of which nothing shows, not even its length.
   *
   * @param question The question, on one line.
   * @returns The answer without surrounding white space. Rejects with {@link SetupStopped} on Ctrl+C.
   */
  async askHidden(question: string): Promise<string> {
    this.output.write(question);
    const nowhere = new Writable({
      write: (_chunk: unknown, _encoding: BufferEncoding, done: () => void): void => done(),
    });
    try {
      return await this.read('', nowhere);
    } finally {
      this.output.write('\n');
    }
  }

  private readonly stop = (): void => this.stopping.abort(new SetupStopped());

  /** Hands what is typed to the question that waits. Without one only Ctrl+C counts. */
  private readonly take = (chunk: Buffer | string): void => {
    if (this.keys) this.keys.write(chunk);
    else if (chunk.toString().includes(CTRL_C)) this.stop();
  };

  private read(question: string, echo: Writable): Promise<string> {
    const { signal } = this.stopping;
    signal.throwIfAborted();
    const keys = new PassThrough();
    // Each question has a reader of its own: one that lives on would offer what was typed before, keys included, to
    // the arrow keys and to its undo.
    const reader = createInterface({ input: keys, output: echo, terminal: true, historySize: 0 });
    this.keys = keys;
    return new Promise((resolve: (answer: string) => void, reject: (reason: Error) => void): void => {
      const finish = (): void => {
        this.keys = undefined;
        signal.removeEventListener('abort', stopped);
        reader.off('close', this.stop);
        // Closed at once, so that the rest of a paste of several lines is not taken for the next answer.
        reader.close();
      };
      const stopped = (): void => {
        finish();
        this.output.write('\n');
        reject(new SetupStopped());
      };
      signal.addEventListener('abort', stopped, { once: true });
      reader.once('SIGINT', this.stop);
      // Ctrl+D on an empty line.
      reader.once('close', this.stop);
      // Ctrl+Z would give the terminal its echo back, and a key pasted after `fg` would show.
      reader.on('SIGTSTP', (): void => {});
      reader.question(question, (answer: string): void => {
        finish();
        resolve(answer.trim());
      });
    });
  }
}

/**
 * Asks a question that is answered with yes or no, again until it is.
 *
 * @param terminal Where it is asked.
 * @param question The question.
 * @param usual What Enter alone means.
 * @returns Whether the answer is yes.
 */
export async function confirm(terminal: Terminal, question: string, usual: boolean): Promise<boolean> {
  for (;;) {
    const answer = (await terminal.ask(`${question} [${usual ? 'Y/n' : 'y/N'}] `)).toLowerCase();
    if (answer === '') return usual;
    if (answer === 'y' || answer === 'yes') return true;
    if (answer === 'n' || answer === 'no') return false;
    terminal.say('Please answer y or n.');
  }
}
