import type {TextProvider,ModelInput,ModelOutput} from '../../core/src/types.js';
export class MockProvider implements TextProvider {
 readonly name='mock';calls=0;
 async generate(input:ModelInput):Promise<ModelOutput>{input.signal?.throwIfAborted();this.calls++;const text=`[모의 · 희수] ${input.messages.at(-1)?.content??''} — 입력을 받았어.`;return {text,tokens:Math.ceil(text.length/3)};}
}
