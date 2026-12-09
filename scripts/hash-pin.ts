import { hashSecret } from "../src/crypto.ts";

async function readPin(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  }
  process.stdout.write("PIN de TI (a digitação não aparece): ");
  process.stdin.setRawMode(true);
  process.stdin.resume();
  let pin = "";
  return new Promise((resolve) => {
    const onData = (data: Buffer) => {
      const text = data.toString("utf8");
      if (text === "\u0003") {
        process.stdin.setRawMode(false);
        process.exit(1);
      }
      if (text === "\r" || text === "\n") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdin.off("data", onData);
        process.stdout.write("\n");
        resolve(pin);
        return;
      }
      if (text === "\u007f" || text === "\b") {
        pin = pin.slice(0, -1);
        return;
      }
      pin += text;
    };
    process.stdin.on("data", onData);
  });
}

const pin = await readPin();
if (!pin || pin.includes("\n") || pin.length > 128) {
  console.error("Informe um PIN de uma linha, com até 128 caracteres. Nada foi gravado.");
  process.exit(1);
}
process.stdout.write(`${await hashSecret(pin)}\n`);
