import { z } from 'zod';
import { defineTool, type OwnTool } from './tool';

/** The name of {@link thinkTool}, by which the tool loop knows that the model wants to think. */
export const THINK_TOOL = 'think_it_through';

/** Lets the model ask for time to think. It does nothing itself: the tool loop asks differently once it was used. */
export const thinkTool: OwnTool = defineTool({
  name: THINK_TOOL,
  description:
    'Gives you time to think before you answer. Call it first for maths, code, a plan, weighing options or a long text. Do not call it for small talk or for what you can simply say.',
  input: z.object({}),
  status: (): string => 'thinking it through',
  run: (): Promise<string> =>
    Promise.resolve('Take your time: work through the question step by step and check the result. Then answer.'),
});
