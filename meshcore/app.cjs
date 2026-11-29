// Passenger starts this module only after the hosting setup is separately approved.
import('./production.mjs').then(({startProduction})=>startProduction()).catch(()=>{
 console.error('MeshCore startup failed. Check private configuration and storage.');process.exitCode=1;
});
