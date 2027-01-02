/** Questions asked on the command line. */

import { createInterface } from 'node:readline';

const ENDED = 'Input ended before an answer was given. Nothing saved.';

/**
 * Ask a question and return the line typed or piped in. A last line without a
 * newline counts as an answer.
 *
 * @throws If input ends (end of file, Ctrl-D, Ctrl-C) before there is a line.
 */
export function askLine(
  question: string,
  input: NodeJS.ReadableStream & { readableEnded?: boolean },
  output: NodeJS.WritableStream,
): Promise<string> {
  // An input that has already ended never reports it again.
  if (input.readableEnded) return Promise.reject(new Error(ENDED));

  const rl = createInterface({ input, output });
  return new Promise((resolve, reject) => {
    let answered = false;
    // `rl.question` never settles when input ends, and misses an unterminated last line.
    rl.once('line', (line) => {
      answered = true;
      resolve(line);
      rl.close();
    });
    rl.once('close', () => {
      if (answered) return;
      output.write('\n'); // keep the error off the question's line
      reject(new Error(ENDED));
    });
    rl.setPrompt(question);
    rl.prompt();
  });
}
