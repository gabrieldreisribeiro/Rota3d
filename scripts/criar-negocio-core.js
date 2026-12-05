// Cria o negocio "Rota3D" no core do FlowGB (um workspace so dele) e mostra o CORE_WORKSPACE_ID.
// Uso: node scripts/criar-negocio-core.js seu-email@exemplo.com
// Precisa de CORE_URL e CORE_API_MASTER_KEY no .env.
const fs = require('fs');
const path = require('path');

const sEnvFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(sEnvFile)) {
  for (const sLine of fs.readFileSync(sEnvFile, 'utf8').split(/\r?\n/)) {
    const objMatch = sLine.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (objMatch && process.env[objMatch[1]] === undefined) process.env[objMatch[1]] = objMatch[2].replace(/^["']|["']$/g, '');
  }
}

const sCoreUrl = String(process.env.CORE_URL || '').replace(/\/$/, '');
const sKey = process.env.CORE_API_MASTER_KEY || '';
const sEmail = process.argv[2];

(async () => {
  if (!sCoreUrl || !sKey) throw new Error('Defina CORE_URL e CORE_API_MASTER_KEY no .env.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sEmail || '')) throw new Error('Informe o e-mail do dono: node scripts/criar-negocio-core.js voce@exemplo.com');
  const objResponse = await fetch(`${sCoreUrl}/api/core/v1/tenants`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Core-Key': sKey },
    body: JSON.stringify({
      businessName: 'Rota3D',
      niche: 'generic',
      owner: { name: 'Rota3D', email: sEmail },
      store: { timeZone: 'America/Sao_Paulo', description: 'Placas 3D de corrida feitas sob encomenda' },
      services: [],
      publicKey: false,
      flows: false,
    }),
  });
  const insResult = await objResponse.json().catch(() => ({}));
  if (!objResponse.ok) throw new Error(`Core respondeu ${objResponse.status}: ${insResult.error || JSON.stringify(insResult)}`);
  console.log('Negócio criado no core.');
  console.log(`\nColoque no .env do Rota3D:\nCORE_WORKSPACE_ID=${insResult.workspace.id}\n`);
  if (insResult.owner && insResult.owner.temporaryPassword) {
    console.log(`Login do dono no core: ${sEmail} / senha temporária: ${insResult.owner.temporaryPassword} (aparece só agora)`);
  }
})().catch((objError) => {
  console.error(objError.message);
  // exitCode em vez de exit(): sair na hora com o fetch aberto derruba o Node no Windows.
  process.exitCode = 1;
});
