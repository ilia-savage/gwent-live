(function(root){
'use strict';
// The HTTP server prepends the same data that the Node worker reads from disk.
function loadData(){
  if (typeof module === 'undefined') return root.GwentCardData;
  const {aliases, factions, cards:ru} = require('../data/legacy-ru.json');
  const en = Object.fromEntries(require('../data/recognition-registry.json').map(c=>[c.id,c]));
  return {aliases,factions,ru,en};
}
const {aliases, factions, ru, en} = loadData();
const faction = value => Object.hasOwn(factions,value) ? factions[value] : value;
const originalNames = new Map(Object.keys(en).filter(id=>ru[id]?.name).map(id=>[ru[id].name,en[id].name]));
function upgrade(record){
  if ('leaderBack' in record) record.leaderBack=faction(record.leaderBack);
  if ('faction' in record) record.faction=faction(record.faction);
  const id=record.formRegistryId||record.registryId||record.cardId||record.id;
  if (!Object.hasOwn(en,id) || !Object.hasOwn(ru,id)) return record;
  const old=ru[id], current=en[id];
  if (!(record._editedName??record._edited) && (record.name===old.name || (old.matchName && record.name===old.matchName))) record.name=current.name;
  if (!(record._editedDescription??record._edited) && record.description===old.description && old.description) record.description=current.description;
  if (record.faction==='Special' && id.startsWith('francesca-findabair-')) record.faction='Scoia’tael';
  return record;
}
function leaderName(value,cards){
  if (!value || cards.some(c=>c.type==='leader' && c.name===value)) return value;
  const name=originalNames.get(value);
  return name && cards.some(c=>c.type==='leader' && c.name===name) ? name : value;
}
const canonical=value=>typeof value==='string'&&Object.hasOwn(aliases,value)?aliases[value]:value;
function migrate(value){
 if(Array.isArray(value))return value.map(migrate);
 if(value&&typeof value==='object'){
  const result={};
  for(const [key,item] of Object.entries(value)){
   const id=canonical(key),next=migrate(item);
   if(Object.hasOwn(result,id)&&JSON.stringify(result[id])!==JSON.stringify(next))throw new Error('Conflicting legacy card IDs: '+id);
   Object.defineProperty(result,id,{value:next,enumerable:true,writable:true,configurable:true});
  }
  return upgrade(result);
 }
 return canonical(value);
}
const api={canonical,migrate,faction,leaderName,ru,en,factions};
root.GwentCardIds=api;
if(typeof module!=='undefined')module.exports=api;
})(globalThis);
