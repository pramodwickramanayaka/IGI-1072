// Signs an installer so that the app accepts it as an update.
//   UPDATE_KEY=<64 letters and digits> node sign.mjs <installer.exe> <version>
//   node sign.mjs --new-key            makes a new key pair
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const HEAD = Buffer.from('302e020100300506032b657004220420', 'hex');
const publicHex = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

if (process.argv[2] === '--new-key') {
  const { privateKey } = generateKeyPairSync('ed25519');
  console.log(`private ${privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('hex')}\npublic  ${publicHex(privateKey)}`);
} else {
  const [file, version] = process.argv.slice(2), seed = (process.env.UPDATE_KEY || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(seed)) throw new Error('UPDATE_KEY is missing or is not 64 letters and digits');
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('The version must look like 1.2.3');
  const key = createPrivateKey({ key: Buffer.concat([HEAD, Buffer.from(seed, 'hex')]), format: 'der', type: 'pkcs8' });
  const wanted = /PUBLIC_KEY: &str = "([0-9a-f]{64})"/.exec(readFileSync(new URL('../src-tauri/src/update.rs', import.meta.url), 'utf8'))[1];
  if (publicHex(key) !== wanted) throw new Error('UPDATE_KEY does not belong to this app. Installed copies would refuse the update');
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(`${file}.sig`, sign(null, Buffer.from(`IGI-1072 ${version} ${hash}`), key).toString('hex'));
  console.log(`signed ${file} as ${version}`);
}
