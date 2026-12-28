import type { UsingClient } from 'seyfert';
import type { Actor } from '../../access';
import type { Answer, AnswerHooks } from '../../answer';
import { LIMITS } from '../../config';
import { buildContext } from '../../context/buildContext';
import { readableChannelIds } from '../../discord/channels';
import type { TextMessage } from '../../llm/gateway';
import type { ToolResult } from '../../malachite/client';
import type { Verdict } from '../../malachite/cliPolicy';
import {
  type HeldCall,
  type LoopTurn,
  type ProposedCall,
  type ResumeLoop,
  runToolLoop,
} from '../../malachite/toolLoop';
import type { OwnTools } from '../../tools/ownTools';
import { ownToolsFor } from '../../tools/ownToolsFor';
import type { OwnTool } from '../../tools/tool';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import { answerFrom, hooksFor } from './answer';
import { channelNameOf } from './channels';
import { AnswerClock } from './clock';
import type { Material } from './gather';
import { type Part, part, partReader } from './part';

/**
 * Asks the model at the gateway and lets it use its tools, until it has answered or a call waits for the owner.
 *
 * @param client The connected bot.
 * @param dependencies The model, the way to Malachite, and who may do what.
 * @param invocation The question, and who is told of the answer while it is written.
 * @param material What the model is given.
 * @param clock Takes the time of the answer.
 * @returns What to send. Once the signal has fired, that is what was written by then.
 */
export async function askWith(
  client: UsingClient,
  dependencies: ChatDependencies,
  invocation: Invocation,
  { input, timeZone, pictures, tools, own, readable }: Material,
  clock: AnswerClock,
): Promise<Answer> {
  const { store, gate, usage, model } = dependencies;
  const { guildId, channelId, asker, messageId, private: alone = false } = invocation;
  const { messages, book, refs } = buildContext(input);
  // The question is the message of the user: what it came with is seen with it.
  const prompt = messages.map((message: TextMessage): TextMessage =>
    message.role === 'user' && pictures.length ? { ...message, images: pictures } : message,
  );
  clock.gathered();

  /** The bot's own tools as someone uses them who has these roles and may read these channels. */
  const usedBy = (actor: Actor, ownTools: readonly OwnTool[], mayRead: ReadonlySet<string>): OwnTools => ({
    tools: ownTools,
    // Without a signal: the loop gives each tool that of whoever waits for it at that moment.
    scope: {
      guildId,
      channelId,
      asker: { ...asker, roleIds: actor.roleIds },
      messageId,
      private: alone,
      readable: mayRead,
      refs: book,
      channelName: (id: string): Promise<string> => channelNameOf(client, id),
      timeZone,
      botId: client.botId,
    },
    onError: (tool: string, error: unknown): void => client.logger.error(`The tool ${tool} failed:`, error),
  });

  /** What the model said last: an answer after a confirmation is counted from there. */
  let latest: LoopTurn | undefined;

  /** Goes on with the answer once somebody has confirmed a call and it has run. */
  const goOn = async (
    resume: ResumeLoop,
    result: ToolResult,
    confirmer: Actor,
    hooks: AnswerHooks,
  ): Promise<Answer> => {
    const again = new AnswerClock(client, dependencies, confirmer.id);
    // Roles and permissions can have changed since the question, and what may be read and used with them. Discord is
    // asked anew who is in which private thread.
    const { value: mayRead } = await partReader(client, hooks.signal)(
      'who may read which channel',
      async (): Promise<Part<Set<string>>> =>
        part(new Set(await readableChannelIds(client, store, guildId, confirmer))),
      part(new Set()),
    );
    const ownNow = usedBy(confirmer, ownToolsFor(dependencies, confirmer), mayRead);
    again.gathered();
    const turn = await resume(result, ownNow, hooksFor(again.listen(hooks), refs));
    again.done(turn, latest);
    latest = turn;
    // What follows belongs to the card and no longer to the message that asked, so it reacts to nothing.
    return answerFrom(client, turn, refs, false);
  };

  const turn = await runToolLoop(prompt, {
    ...hooksFor(clock.listen(invocation), refs),
    complete: usage.meter(asker.id, model.complete),
    tools,
    own: usedBy(asker, own, readable),
    reasoningEffort: model.toolReasoningEffort,
    deepModel: model.deepModel,
    deep: invocation.deep,
    limits: {
      steps: LIMITS.toolSteps,
      calls: LIMITS.toolCalls,
      resultTokens: LIMITS.toolResultTokens,
      tokensPerResult: LIMITS.tokensPerToolResult,
    },
    judge: (call: ProposedCall): Verdict => gate.judge(asker.id, call),
    read: (call: ProposedCall): Promise<ToolResult> => gate.read(asker.id, call),
    propose: (call: ProposedCall, resume: ResumeLoop): Promise<HeldCall> =>
      gate.proposeCall(
        asker.id,
        call,
        (result: ToolResult, confirmer: Actor, hooks: AnswerHooks = {}): Promise<Answer> =>
          goOn(resume, result, confirmer, hooks),
      ),
  });
  clock.done(turn);
  latest = turn;
  return answerFrom(client, turn, refs, messageId !== undefined);
}
