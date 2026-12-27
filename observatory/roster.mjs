// Slot 75 changed identity. R001 starts with no catalog or release baseline.
// Only the exact previous production state may contain the retired ID.
export const originalIDs=Array.from({length:100},(_,i)=>'A'+String(i+1).padStart(3,'0'));
export const IDS=originalIDs.map(id=>id==='A075'?'R001':id);
export const transitionDigest='6a63a44f087e61c75ba52109055449c25b5cbef1b859e06e82996e1911e66785';
export const transitionSeries='5d201bff5b6435027a555cbee4103e9f61b797e6e41d571adaeac518663164a6';
export const beforeTransition=(digest)=>digest===transitionDigest;
