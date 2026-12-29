// Every refusal carries a code for programs and a sentence for people. Anything else that is
// thrown is a fault of the program.
export class BoardError extends Error{
  constructor(code,message,details={}){super(message);this.code=code;this.details=details}
}
export const refuse=(code,message,details)=>{throw new BoardError(code,message,details)}
