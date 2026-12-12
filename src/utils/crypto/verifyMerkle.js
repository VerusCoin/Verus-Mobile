const Buffer = require('safe-buffer').Buffer;
import { reverse } from '../buffer';
import { sha256 } from './hash';

export const calculateMerkleRoot = (txid, proof, pos, txBlockHeight) => {
  let index = pos
  let hash = txid;
  let serialized;

  for (let i = 0; i < proof.length; i++) {
    const _hashBuff = Buffer.from(hash, 'hex');
    const _proofBuff = Buffer.from(proof[i], 'hex');

    if ((pos & 1) == 0) {
      serialized = Buffer.concat([reverse(_hashBuff), reverse(_proofBuff)]);
    } else {
      serialized = Buffer.concat([reverse(_proofBuff), reverse(_hashBuff)]);
    }

    hash = reverse(sha256(sha256(serialized))).toString('hex');
    pos /= 2;
  }
  
  return {
    root: hash,
    index: index,
    height: txBlockHeight
  };
}
