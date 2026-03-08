import recast from "recast";

function hasScope(key: string, scope: string[][]): boolean {
    return scope.some((s) => {
        return s.some(k => k === key)
    })
}

const GLOBALS_ALLOWED =
    'Infinity,undefined,NaN,isFinite,isNaN,parseFloat,parseInt,decodeURI,' +
    'decodeURIComponent,encodeURI,encodeURIComponent,Math,Number,Date,Array,' +
    'Object,Boolean,String,RegExp,Map,Set,JSON,Intl,BigInt,console,Error,Symbol'

function isGloballyAllowed(key: string): boolean {
    const allowedGlobals = GLOBALS_ALLOWED.split(',')
    return allowedGlobals.includes(key)
}

/**
 * 处理模板中的表达式
 */
export function templateExpression(expression: string, options: {
    bindingMetadata: any
    scope: string[][]
}): string {

    const { bindingMetadata, scope } = options

    const expressionAST = recast.parse(expression)
    const b = recast.types.builders

    /**
     * 处理表达式中的所有标识符，看看它们是否在bindingMetadata中，如果在的话就替换成属性访问
     */
    recast.visit(expressionAST, {
        visitIdentifier(path): any {

            const identifierNode = path.node;
            const identifierName = identifierNode.name;
            const parentNode = path.parent.node; // 获取直接父节点

            // 节点校验工具
            const types = recast.types.namedTypes;

            // 核心判断：是否是 MemberExpression 的 property 部分
            const isMemberProp = (
                // 父节点是 MemberExpression
                types.MemberExpression.check(parentNode) &&
                // 当前 Identifier 是父节点的 property 属性（属性部分）
                parentNode.property === identifierNode &&
                // 且是属性标识符（点访问）
                parentNode.computed === false
            );

            if (isMemberProp) {
                return this.traverse(path)
            }

            if (path.value.name in bindingMetadata) {
                const type = bindingMetadata[path.value.name]
                if (type === 'data') {
                    path.replace(b.memberExpression(b.identifier('$setup'), path.value, false))
                }
                else if (type === 'props') {
                    path.replace(b.memberExpression(b.identifier('$props'), path.value, false))
                }
            }
            else if (!hasScope(path.value.name, scope) && !isGloballyAllowed(path.value.name)) {
                path.replace(b.memberExpression(b.identifier('_ctx'), path.value, false))
            }
            return false
        }
    })

    return recast.print(expressionAST).code

}

/**
 * 处理模板中的事件处理器
 * 可能是一个表达式，也可能是一个属性访问符或者标识符
 * - 如果是属性访问符或者标识符，则直接为其添加前缀（$setup或者$props）
 * - 如果是箭头函数或者普通函数，则需要处理函数体中的表达式，为其中的标识符添加前缀（$setup或者$props）
 * - 其他情况，则包装一个箭头函数，函数体为表达式，并为其中的标识符添加前缀（$setup或者$props）
 * 额外优化：添加缓存
 */
export function templateEventHandler(expressionStr: string, bindingMetadata: any, cacheIndex: number): {
    isMethodExpression: boolean
    code: any
} {

    let expressionAST = recast.parse(expressionStr)
    const b = recast.types.builders
    let isMethodExpression = false
    console.log('templateEventHandler expressionStr', expressionStr)

    /**
     * foo、foo.bar 和 foo['bar'] 会被视为方法事件处理器，此时不需要做额外处理
     * 箭头函数也不需要处理，因为它们已经是函数表达式了
     * TODO：普通函数支持的话，需要添加一个类似：const xxx = expression的字符串，让其即使是匿名普通函数，也可以作为函数表达式，而不是函数声明
     */
    if (expressionAST.program.body[0].type === 'ExpressionStatement') {
        const expression = expressionAST.program.body[0].expression
        console.log('templateEventHandler expression.type', expression.type)
        // // 如果不是一个箭头函数或者foo、foo.bar这种，则包装一个箭头函数，函数体为表达式
        if (expression.type !== 'ArrowFunctionExpression' && expression.type !== 'Identifier' && expression.type !== 'MemberExpression') {
            expressionAST = recast.parse(`() => ${expressionStr}`)
        }

        if (expression.type !== 'Identifier' || expression.type !== 'MemberExpression') {
            isMethodExpression = true
        }

    }


    /**
     * 处理表达式中的所有标识符，看看它们是否在bindingMetadata中，如果在的话就替换成属性访问
     */
    recast.visit(expressionAST, {
        visitIdentifier(path): any {
            if (path.value.name in bindingMetadata) {
                const type = bindingMetadata[path.value.name]
                if (type === 'data') {
                    path.replace(b.memberExpression(b.identifier('$setup'), path.value, false))
                }
                else if (type === 'props') {
                    path.replace(b.memberExpression(b.identifier('$props'), path.value, false))
                }
            }
            return false
        }
    })

    return {
        isMethodExpression,
        code: `_cache[${cacheIndex}] || (_cache[${cacheIndex}] = ${recast.print(expressionAST).code})`,
    }

}

/**
 * 处理模板中的for指令的表达式，将其封装为一个箭头函数表达式，并处理其中的标识符为属性访问
 * expression是类似：item in list或者(item, index) in list这样的字符
 */
export function templateForExpression(expression: string): {
    parameters: string[]
    source: string
} {
    // 解析 item in list 这种表达式
    const [data, source] = expression.split(' in ')
    if (!data || !source) {
        // 异常
        throw new Error('v-for指令解析失败，无法匹配数据源和迭代变量')
    }

    /**
     * 包装data不分为一个箭头函数表达式
     */
    let dataFnExpression = `${data.trim()} => {}`

    const dataFnAST = recast.parse(dataFnExpression)

    const parameters: string[] = []

    recast.visit(dataFnAST, {
        visitIdentifier(path): any {
            parameters.push(path.value.name)
            return false
        }
    })


    return {
        parameters,
        source,
    }

}
