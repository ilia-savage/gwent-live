'use strict';

const forge = require('node-forge');
const { X509Certificate } = require('node:crypto');
const { readFile, writeFile, mkdir } = require('node:fs/promises');
const path = require('node:path');

const keys = () => new Promise((resolve, reject) => {
  forge.pki.rsa.generateKeyPair({ bits: 2048, workers: -1 }, (error, result) =>
    error ? reject(error) : resolve(result));
});

async function generateIdentity(ip) {
  const [rootKeys, serverKeys] = await Promise.all([keys(), keys()]);
  const rootName = [{ name: 'commonName', value: 'Gwent Live - ' + ip }];
  function certificate(key, subject, issuer, extensions) {
    const cert = forge.pki.createCertificate();
    cert.publicKey = key;
    cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(15));
    cert.validity.notBefore = new Date(Date.now() - 86_400_000);
    cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000);
    cert.setSubject(subject);
    cert.setIssuer(issuer);
    cert.setExtensions(extensions);
    cert.sign(rootKeys.privateKey, forge.md.sha256.create());
    return forge.pki.certificateToPem(cert);
  }
  const ca = certificate(rootKeys.publicKey, rootName, rootName, [
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
    { name: 'subjectKeyIdentifier' }
  ]);
  const leaf = certificate(serverKeys.publicKey, [{ name: 'commonName', value: ip }], rootName, [
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip }] }
  ]);
  // Only the server key is persisted. The trusted root's signing key is discarded.
  return { ca, leaf, key: forge.pki.privateKeyToPem(serverKeys.privateKey) };
}

async function loadIdentity(directory, ip) {
  const filename = path.join(directory, ip + '.json');
  try {
    const identity = JSON.parse(await readFile(filename, 'utf8'));
    const leaf = new X509Certificate(identity.leaf);
    if (leaf.checkIP(ip) && Date.parse(leaf.validTo) > Date.now()) return identity;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const identity = await generateIdentity(ip);
  await mkdir(directory, { recursive: true });
  await writeFile(filename, JSON.stringify(identity), { mode: 0o600 });
  return identity;
}

module.exports = { loadIdentity };
