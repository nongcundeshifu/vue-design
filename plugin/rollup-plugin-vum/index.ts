
import { compile } from '../../src/design/compiler/compiler-4.ts'
import { basename } from 'path'
import {compilerScript} from "../../src/design/compiler/compilerScript.ts";

const name = 'rollup-plugin-vum'




function transformVUM(code: string, name: string) {

    const scriptReg = /<script(\s+[^>]*?)?>([\s\S]*?)<\/script>/gms;
    const templateReg = /<template(\s+[^>]*?)?>([\s\S]*?)<\/template>/gms;

    const scriptMatch = scriptReg.exec(code)
    const templateMatch = templateReg.exec(code)

    const scriptContent = scriptMatch ? scriptMatch[2].trim() : ''
    const templateContent = templateMatch ? templateMatch[2].trim() : ''



    const compilerScriptContext = {
        name,
    }

    const setupResult = compilerScript(scriptContent, compilerScriptContext)

    const compileCode = compile(templateContent, {
        bindingMetadata: setupResult.bindingMetadata,
    })

    return `
        ${setupResult.code}
        import { h, _toDisplayString, _createCommentVNode, _createTextVNode, _renderList } from '@/design/renderer/tools.ts'
        __sfc__.render = ${compileCode}
        export default __sfc__
    `

}

export default function handleVUM() {
    const test = /\.vum$/
    return {
        name,
        transform(code: string, id: string) {

            if (!test.test(id)) {
                return null
            }

            const name = basename(id, '.vum')

            const handleContent = transformVUM(code, name)
            return {
                code: handleContent,
                map: null,
            }


        },
    }

}


