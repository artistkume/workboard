import {openBoard,actorOf,person,Board} from './core/board.mjs'
import {BoardError,refuse} from './core/error.mjs'
import {accept,operations as basic} from './core/operations.mjs'
import {operations as data} from './data/operations.mjs'
import {operations as automation} from './automation/operations.mjs'
import {operations as setup} from './setup.mjs'

// The local API. Import this file from any Node program, or run board.mjs, to use a board
// without Orca. Results are plain JSON. A refusal is a BoardError with a code.
export const VERSION='4.0'
export const operations={...basic,...data,...automation,...setup}
export {openBoard,actorOf,person,Board,BoardError}
export async function call(board,name,input={},actor=person()){
  if(Object.hasOwn(basic,name))return board.call(name,input,actor)
  const op=Object.hasOwn(operations,name)?operations[name]:refuse('no_operation','없는 기능입니다: '+name,{name})
  return op.run(board,accept(name,op,input),actor)
}
