// The same model/rules are used in the controller and on the authoritative server.
const readline=require('node:readline'),M=require('./game-model');
readline.createInterface({input:process.stdin}).on('line',line=>{
  try{const request=JSON.parse(line);let state;if(request.catalog)M.setCatalog(request.catalog);
    if(request.action?.type==='import'){state=M.normalize(request.action.state);if(!state.cards.length&&state.round===1&&!state.roundHistory.length)state.startingPlayer||=Math.random()<.5?'top':'bottom';}
    else state=M.reduce(request.state||M.blank(),request.action);
    const game=M.create(state);process.stdout.write(JSON.stringify({state:game.state(),view:game.view()})+'\n');
  }catch(error){process.stdout.write(JSON.stringify({error:error.message})+'\n');}
});
