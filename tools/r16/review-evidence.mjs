// Optional offline preflight for the evidence index. Provenance comes from
// the trusted verifier, never the executing model or an assertion in a sample.
// Recipients still need to inspect the actual records and sign ACCEPTANCE.csv.
export function reviewEvidence(release,record){
 const gaps=[];
 const samples=Array.isArray(record?.samples)?record.samples:[];
 const commit=release?.source?.commit,device=release?.hash,provider=release?.provider?.hash;
 if(!/^[a-f0-9]{40}$/.test(commit)||![device,provider].every(hash=>/^[a-f0-9]{64}$/.test(hash)))
  gaps.push('missing_identity');
 const names=['handshake','single','ambiguous'];
 for(const name of names){
  const rows=samples.filter(s=>s?.name===name);
  const s=rows[0];
  if(rows.length!==1||s.source!=='device'||!s.receiver||!s.path||s.commit!==commit||
    s.deviceHash!==device||s.providerHash!==provider)gaps.push(name);
 }
 if(!Array.isArray(record?.unresolved)||record.unresolved.length)gaps.push('unresolved');
 if(record?.releaseConfirmed!==true)gaps.push('release');
 return {complete:gaps.length===0,gaps,productionApproved:false};
}
