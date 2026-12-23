// Fails on tabs, trailing spaces and lines over 100 characters in src/ and test/.
import { readFileSync, readdirSync } from 'node:fs';

let problems = 0;

for (const dir of ['src', 'test']) {
  for (const name of readdirSync(dir)) {
    const lines = readFileSync(`${dir}/${name}`, 'utf8').split('\n');

    lines.forEach((line, index) => {
      if (/\t|\s$/.test(line) || line.length > 100) {
        console.log(`${dir}/${name}:${index + 1}: style`);
        problems += 1;
      }
    });
  }
}

process.exitCode = problems ? 1 : 0;
