// 编译器的实现（配合rollup插件）


import {
    templateEventHandler,
    templateExpression, templateForExpression
} from "./templateExpression.ts";
import {escapeJsString} from "./tools.ts";

type Token = {
    type: string
    name?: string
    content?: string
}

type ExpressionNode = {
    type: 'Expression',
    content: string
}

type NormalizationProps = {
    type: 'Attribute' | 'Directive' | 'EventHandler' | 'DynamicBinding'
    name: string
    value: any
}

type TemplateASTNode = {
    type: 'Root' | 'Element' | 'Text' | 'Interpolation' | 'Comment'
    tag?: string
    // 仅在文本或者表达式节点时，其值可能是一个数组
    content?: string | ExpressionNode | (string | ExpressionNode)[]
    children?: (TemplateASTNode | null)[]
    isSelfClosing?: boolean
    isComponent?: boolean
    props?: any[]
    // 统一化处理的Props
    normalizationProps?: NormalizationProps[]
    // 其节点对应的js AST节点
    jsNode?: any
    // 是否是一个v-if节点
    ifNode?: boolean
    // 是否是一个v-else节点
    elseNode?: boolean
    // 是否是一个v-else-if节点
    elseIfNode?: boolean
    // if的表达式，包括else if
    ifExpressions?: string
}

type TemplateASTContext = {
    currentNode: TemplateASTNode | null,
    childIndex: number
    parent: TemplateASTNode | null
    replaceNode: (this: TemplateASTContext, newNode: TemplateASTNode) => void
    removeNode: () => void
    nodeTransforms: Array<(astNode: TemplateASTNode, context: TemplateASTContext) => (() => void) | void>
    bindingMetadata: any
    /**
     * 作用域，处理v-for中的作用域变量
     */
    scope: string[][]
    addScopeVariables: (variables: string[]) => void
    removeScopeVariables: () => void,
    cacheIndex: number
    requestCacheIndex: () => number
}

const State = {
    initial: 1,
    tagOpen: 2,
    tagOpenName: 3,
    text: 4,
    tagEnd: 5,
    tagEndName: 6,
}



// ----------------分割----------------

/**
 * 对模板的标记化处理（简单版）
 * 例如<p>vue</p>会被标记化为三个token：开始标签token、文本token、结束标签token
 */
function tokenize(source: string): Token[] {
    // 状态机的状态
    let currentState = State.initial

    // 缓存字符
    const chars = []

    // 存放生成的token
    const tokens: Token[] = []

    // 遍历模板字符串的每一个字符
    for (let i = 0; i < source.length; i++) {
        const char = source[i]!

        switch (currentState) {
            case State.initial:
                if (char === '<') {
                    currentState = State.tagOpen
                } else if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                    currentState = State.text
                }
                break
            case State.tagOpen:
                if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                    currentState = State.tagOpenName
                } else if (char === '/') {
                    currentState = State.tagEnd
                }
                break
            case State.tagOpenName:
                if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                } else if (char === '>') {
                    const tagName = chars.join('')
                    tokens.push({
                        type: 'tagOpen',
                        name: tagName,
                    })
                    chars.length = 0
                    currentState = State.initial
                }
                break
            case State.text:
                if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                } else if (char === '<') {
                    const textContent = chars.join('')
                    tokens.push({
                        type: 'text',
                        content: textContent,
                    })
                    chars.length = 0
                    currentState = State.tagOpen
                }
                break
            case State.tagEnd:
                if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                    currentState = State.tagEndName
                }
                break
            case State.tagEndName:
                if (isAlpha(char) || isDigit(char)) {
                    chars.push(char)
                } else if (char === '>') {
                    const tagName = chars.join('')
                    tokens.push({
                        type: 'tagEnd',
                        name: tagName,
                    })
                    chars.length = 0
                    currentState = State.initial
                }
                break
        }
    }

    return tokens

}


/**
 * 构建模板AST树，简单版
 */
function templateAST(tokens: Token[]) {

    const ast: TemplateASTNode = {
        type: 'Root',
        children: [],
    }

    /**
     * 节点栈
     */
    const elementStack = [ast]

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!
        switch (token.type) {
            case 'tagOpen':
                const elementNode: TemplateASTNode = {
                    type: 'Element',
                    tag: token.name,
                    children: [],
                }
                elementStack.push(elementNode)
                break
            case 'text':
                const textNode: TemplateASTNode = {
                    type: 'Text',
                    content: token.content,
                }
                const parentElement = elementStack[elementStack.length - 1]!
                parentElement.children!.push(textNode)
                break
            case 'tagEnd':
                const node = elementStack[elementStack.length - 1]!
                if (node.type === 'Element' && node.tag === token.name) {
                    elementStack.pop()
                    const parent = elementStack[elementStack.length - 1]!
                    parent.children!.push(node)
                }
                else {
                    // 匹配不到开始标签，说明模板有误
                    throw new Error(`标签不匹配: </${token.name}>`)
                }
                break
        }
    }
    return ast

}

// ----------------分割----------------

/**
 * 文本模式
 */
const TextMode = {
    Data: 1,
    RCDATA: 2,
    RAWTEXT: 3,
    // CDATA: 4,
} as const

type TextMode = typeof TextMode[keyof typeof TextMode]

/**
 * 解析上下文
 */
type ParseContext = {
    source: string
    mode: TextMode,
    // 解析位置前进num个字符
    advanceBy: (num: number) => void
    // 消费空白字符
    advanceSpaces: () => void
}

/**
 * 解析属性
 * 只有在开始标签才会进行属性解析
 * 这里仅解析属性，不处理指令、动态绑定等逻辑，交给后续阶段处理
 */
function parseAttributes(context: ParseContext) {
    const { advanceSpaces, advanceBy } = context

    const props: any[] = []
    const whileCount = whileUnLimited()

    /**
     * 不以 > 开头
     * 属性只有=两边可以添加空白内容
     * 优化其代码逻辑，属性解析可以看做不断消费这三种情况：[属性名] [? =] [? 属性值] 你可以将v-show、:xxx 也作为一个属性名来看待
     */
    while (whileCount.count && (context.source[0] !== '>' && !context.source.startsWith('/>')) ) {
        advanceSpaces()
        // 处理属性解析
        // 解析属性名称，同时兼容:data、@click这种写法。
        const match = /^[a-z@:][^\t\r\n\f/>= ]*/i.exec(context.source)
        if (!match) {
            throw new Error('动态属性解析失败，无法匹配属性名称')
        }
        const name = match[0]
        advanceBy(name.length)
        advanceSpaces()
        // 解析等号
        if (context.source[0] !== '=') {
            // 布尔属性
            props.push({
                type: 'Attribute',
                name,
                value: true,
            })
            continue
        }
        advanceBy(1)
        advanceSpaces()
        // 解析属性值
        const match2 = /^"([^"]*)"/i.exec(context.source) || /^'([^"]*)'/i.exec(context.source)
        if (!match2) {
            throw new Error('动态属性解析失败，无法匹配属性值')
        }
        advanceBy(match2[0].length)
        advanceSpaces()
        props.push({
            type: 'Attribute',
            name,
            value: match2[1],
        })
    }

    return props
}

/**
 * 解析标签
 * 里面使用正则进行匹配
 */
function parseTag(context: ParseContext, type: 'start' | 'end' = 'start'): TemplateASTNode {
    const { advanceSpaces, advanceBy } = context

    // 匹配正则（开始标签和结束标签）注意正则里面有一个空格的
    // 例如：/^<\/([a-z][^\t\r\n\f />]*)/i.exec('</div   >')  结果：['</div', 'div', index: 0, input: '</div   >', groups: undefined]
    const match = type === 'start' ? /^<([a-z][^\t\r\n\f />]*)/i.exec(context.source) : /^<\/([a-z][^\t\r\n\f />]*)/i.exec(context.source)
    if (!match) {
        console.error('标签解析失败：无法匹配标签名', context.source)
        throw new Error('标签解析失败：无法匹配标签名')
    }
    // 匹配成功后，正则表达式的第一个捕获组的值就是标签名称
    const tag = match[1]
    advanceBy(match[0].length)
    advanceSpaces()

    // 处理属性，props 数组是由指令节点与属性节点共同组成的数组
    const props = type === 'start' ? parseAttributes(context) : []


    // 如果消费完毕后，其仍然以 /> 开头，则说明是自闭合标签
    const isSelfClosing = context.source.startsWith('/>')
    advanceBy(isSelfClosing ? 2 : 1)
    advanceSpaces()

    let isComponent = false
    /**
     * 处理组件或者html标签
     * 如果开头是大写，则是组件
     */
    if (tag![0]! >= 'A' && tag![0]! <= 'Z') {
        isComponent = true
    }

    return {
        type: 'Element',
        tag,
        isComponent,
        isSelfClosing,
        props,
        children: [],
    }
}

/**
 * 处理标签节点
 */
function parseElement(context: ParseContext, ancestors: any[]) {
    const element = parseTag(context)
    if (element.isSelfClosing) return element
    ancestors.push(element)

    const mode = context.mode

    /**
     * 对于其子内容来说，需要处理文本模式的切换
     */
    if (element.tag === 'textarea' || element.tag === 'title') {
        context.mode = TextMode.RCDATA
    }
    else if (/style|xmp|iframe|noembed|noframes|noscript/.test(element.tag!)) {
        context.mode = TextMode.RAWTEXT
    }
    else {
        context.mode = TextMode.Data
    }

    element.children = parseChildren(context, ancestors)
    ancestors.pop()

    if (context.source.startsWith(`</${element.tag}`)) {
        parseTag(context, 'end')
    }
    else {
        console.error('缺少闭合标签', element.tag)
    }
    // 恢复之前的mode
    context.mode = mode
    return element

}
/**
 * 处理注释节点
 * <!-- xxxx -->
 */
function parseComment(context: ParseContext): TemplateASTNode {
    const { advanceBy } = context

    // 消费<!--
    advanceBy(4)

    const index = context.source.indexOf('-->')

    if (index !== -1) {

        const value = context.source.slice(0, index)
        advanceBy(value.length + 3)
        return {
            type: 'Comment',
            content: value,
        }

    }
    throw new Error('注释节点解析失败，缺少结束标记-->')

}

/**
 * html字符实体表(部分）
 */
const namedCharacterReferences: Record<string, string> = {
    'gt': '>',
    'gt;': '>',
    'lt': '<',
    'lt;': '<',
    'ltcc;': '⪦',
}
// 上面字符实体引用中最长的名称长度
const maxCRNameLength = Object.keys(namedCharacterReferences).reduce((accumulator, currentValue) => {
    return Math.max(accumulator, currentValue.length)
}, 0)

/**
 * 解析html字符实体引用（简化版，仅支持上面几个，不考虑属性中的码点兼容和数字字符实体等）
 * 如果是属性中的文本，则不考虑解析字符实体引用
 * 例如：a&ltccbbb
 */
function decodeHTMLNamedCharacterReference(rawText: string) {

    let decodeText = ''

    let index = 0
    const whileCount = whileUnLimited()
    while (whileCount.count && index < rawText.length) {

        if (rawText[index] === '&') {
            // 可能存在字符实体
            let str = rawText.slice(index + 1, index + 1 + maxCRNameLength)
            const whileCount = whileUnLimited()
            while (whileCount.count && str.length && !namedCharacterReferences[str]) {
                str = str.slice(0, str.length - 1)
            }
            if (str.length) {
                // 找到字符实体
                decodeText += namedCharacterReferences[str]
                index += 1 + str.length
            }
            else {
                // 找不到字符实体
                decodeText += rawText[index]
                index++
            }

        }
        else {
            decodeText += rawText[index]
            index++
        }


    }
    return decodeText

}

/**
 * 判断是否和当前栈中最后一个标签匹配
 */
function isMatchEndTag(context: ParseContext, ancestors: any[]) {
    const tag = ancestors[ancestors.length - 1]?.tag

    return !!(tag && context.source.startsWith(`</${tag}`));

}

/**
 * 处理文本节点
 * parseText 函数会将下一个 < 和 {{ 字符之前的所有字符都视作文本节点的内容。但是要注意，如果是RCDATA或者RAWTEXT模式，解析文本节点时需要特殊处理。
 * RCDATA：不支持标签，支持文本插值和html字符实体
 * RAWTEXT：不支持标签、文本插值和html字符实体
 * 文本节点不需要考虑空格和换行的问题，需要保留
 */
function parseText(context: ParseContext, ancestors: any[]): TemplateASTNode {
    const { advanceBy, mode } = context

    const whileCount = whileUnLimited()

    let content = ''

    while(whileCount.count && context.source) {

        const matchEndTag = isMatchEndTag(context, ancestors)

        // 如果匹配到结束标签，则可以中断解析
        if ((mode === TextMode.RCDATA || mode === TextMode.RAWTEXT) && matchEndTag) {
            break
        }

        if (context.source.startsWith('{{')) {
            // 该模式下也不支持文本插值，其他模式支持文本解析
            if (mode !== TextMode.RAWTEXT) {
                // 中止，使其解析文本插值
                break
            }

        }
        if (context.source[0] === '<') {
            if (mode === TextMode.Data) {
                // 中止，使其解析下一个标签
                break
            }
        }

        /**
         * 移除特殊字符
         */
        if (/[\t\r\n\f]/.test(context.source[0]!)) {
            advanceBy(1)
            continue
        }
        /**
         * 字符之间仅保留一个空格
         */
        if (context.source[0] === ' ') {
            if (content[content.length - 1] === ' ') {
                advanceBy(1)
                continue
            }
        }

        // 继续解析文本内容
        content += context.source[0]
        advanceBy(1)
    }
    content = (mode !== TextMode.RAWTEXT) ? decodeHTMLNamedCharacterReference(content) : content
    return {
        type: "Text",
        content,
    }

}

/**
 * 处理插值节点
 */
function parseInterpolation(context: ParseContext): TemplateASTNode {

    const { advanceBy } = context

    // 消费{{
    advanceBy(2)

    const index = context.source.indexOf('}}')

    if (index !== -1) {

        const value = context.source.slice(0, index)
        advanceBy(value.length + 2)
        return {
            type: 'Interpolation',
            content: {
                type: 'Expression',
                content: decodeHTMLNamedCharacterReference(value),
            }
        }

    }
    throw new Error('插值解析失败，缺少结束标记}}')


}

/**
 * 判断是否停止状态机
 */
function isEnd(context: ParseContext, ancestors: any[]) {
    if (!context.source) {
        return true
    }

    /**
     * 遇到结束标签时停止
     * 为了兼容一些没有闭合标签的解析情况，这里需要遍历祖先节点栈，检查当前的source是否以某个祖先节点的结束标签开头
     * 正常也可以只检查栈顶节点的结束标签，但这样会导致一些没有闭合标签的情况无法正确解析
     */
    for (let i = ancestors.length - 1; i >= 0; i--) {
        const tag = ancestors[i]!.tag
        if (context.source.startsWith(`</${tag}`)) {
            return true
        }
    }
    return false
}

/**
 * 解析字符串模板，生成模板AST树
 * ancestors表示由父代节点构成的栈，用于维护节点间的父子级关系，这和解析tokens时的那个栈类似
 */
function parseChildren(context: ParseContext, ancestors: any[]): TemplateASTNode[] {
    const nodes: TemplateASTNode[] = []

    const { mode, advanceSpaces } = context
    const whileCount = whileUnLimited()
    /**
     * 只要不结束就一直解析
     * 内部等同于一个状态机，不停地处理字符，和tokenize的区别在于，他会递归调用自己并处理子节点为模板AST节点
     */
    while (whileCount.count && !isEnd(context, ancestors)) {



        let node: TemplateASTNode | undefined
        /**
         * 只有在Data或RCDATA模式下，才能解析插值
         */
        if (mode === TextMode.Data || mode === TextMode.RCDATA) {
            /**
             * 只有在Data模式下才能解析标签和注释节点之类的
             */
            if (mode === TextMode.Data && context.source[0] === '<') {
                // 处理注释节点
                if (context.source[1] === '!' && context.source.startsWith('<!--')) {
                    node = parseComment(context)
                }
                else if (context.source[1] === '/') {
                    // 这里直接抛出异常了，因为理论上来说，如果正常的话遇到结束标签，应该是在isEnd函数中就已经处理掉了
                    throw new Error('无效的结束标签')
                }
                else if (/[a-z]/i.test(context.source[1] || '')) {
                    // 处理标签节点
                    node = parseElement(context, ancestors)
                }
            }
            else if (context.source.startsWith('{{')) {
                // 处理插值节点
                node = parseInterpolation(context)
            }
        }

        if (!node) {
            // node不存在，则直接全部作为文本节点处理，外层isEnd作为循环结束判断，所以如果
            node = parseText(context, ancestors)

        }
        nodes.push(node)


    }

    return nodes
}

/**
 * 解析模板字符串，生成抽象语法树
 */
function parse(source: string): TemplateASTNode {

    // 简单版本的
    // const tokens = tokenize(source)
    // return templateAST(tokens)

    const context: ParseContext = {
        source,
        mode: TextMode.Data,
        advanceBy(num) {
            context.source = context.source.slice(num)
        },
        advanceSpaces() {
            // 匹配开头字符的空白内容（注意，正则里面有一个空格）
            const match = /^[\t\r\n\f ]+/.exec(context.source)
            if (match) {
                context.advanceBy(match[0]!.length)
            }
        },
    }

    const nodes = parseChildren(context, [])

    return {
        type: "Root",
        children: nodes,
    }

}


// ----------------分割----------------


/**
 * 转换节点
 * 其转换函数nodeTransforms遵循类似洋葱模型的执行机制
 * 其分为节点进入和退出，类似koa请求的request和response
 */
function traverseNode(templateASTNode: TemplateASTNode, context: TemplateASTContext) {

    const ast = templateASTNode

    const nodeTransforms = context.nodeTransforms

    const exitFns: (() => void)[] = []


    context.currentNode = ast
    /**
     * 调用节点转换函数，进行节点转换
     */
    for (let i = 0; i < nodeTransforms.length; i += 1) {
        const transform = nodeTransforms[i]!
        const callback = transform(ast, context)
        if (context.currentNode === null) {
            // 说明触发了节点删除，直接返回
            return
        }
        if (callback) {
            exitFns.unshift(callback)
        }
    }

    if (Array.isArray(ast.children)) {
        ast.children.forEach((node, index) => {
            if (!node) {
                return
            }
            context.parent = ast
            context.childIndex = index

            traverseNode(node, context)
        })

    }

    for (let i = 0; i < exitFns.length; i += 1) {
        exitFns[i]!()
        if (context.currentNode === null) {
            // 说明触发了节点删除，直接返回
            return
        }
    }


}

/**
 * 自己定义的js AST结构
 * 参考：<div><p>Vue</p><p>Template</p></div>
 * function render() {
 *   return h('div', [
 *     h('p', 'Vue'),
 *     h('p', 'Template')
 *   ])
 * }
 */

/**
 * 标识符
 */
type IdentifierNode = {
    type: 'Identifier',
    name: string,
}

/**
 * 返回语句
 */
type ReturnStatement = {
    type: 'ReturnStatement',
    return: any
}

/**
 * 函数声明的AST（不是调用）
 */
type FunctionDeclNode = {
    type: 'FunctionDecl'
    id: IdentifierNode
    // 应该是一个参数名称
    params: IdentifierNode[]
    body: any[]
    arrowFunction?: boolean
}


/**
 * 函数调用
 */
type CallExpression = {
    type: 'FunctionCall'
    callee: IdentifierNode
    arguments: any[]
}

/**
 * 三元表达式
 */
type ConditionalExpression = {
    type: 'ConditionalExpression'
    expression: any
    left: any
    right: any
}

/**
 * 文本字面量
 */
type StringLiteral = {
    type: 'StringLiteral'
    value: string
}

/**
 * 数组字面量
 */
type ArrayLiteral = {
    type: 'ArrayLiteral'
    elements: any[]
}

/**
 * 对象字面量
 */
type ObjectLiteral = {
    type: 'ObjectLiteral',
    properties: Record<string, any>
}

/**
 * 表达式
 */
type Expression = {
    type: 'Expression',
    value: string
}

/**
 * js AST
 * 这里暂时定义为函数声明节点
 */
type JsAST = FunctionDeclNode | ArrayLiteral | CallExpression | StringLiteral | IdentifierNode | ReturnStatement | Expression | ObjectLiteral | ConditionalExpression

function createIdentifier(name: string): IdentifierNode {
    return {
        type: 'Identifier',
        name,
    }
}
function createStringLiteral(value: string): StringLiteral {
    return {
        type: 'StringLiteral',
        value,
    }
}
function createArrayLiteral(elements: any[]): ArrayLiteral {
    return {
        type: 'ArrayLiteral',
        elements,
    }
}

function createObjectLiteral(properties: Record<string, any>): ObjectLiteral {
    return {
        type: 'ObjectLiteral',
        properties,
    }
}

function createCallExpression(callee: IdentifierNode, args: any[]): CallExpression {
    return {
        type: 'FunctionCall',
        callee,
        arguments: args,
    }
}

function createExpression(value: string): Expression {
    return {
        type: 'Expression',
        value,
    }
}

function createConditionalExpression(expression: any, left: any, right: any): ConditionalExpression {
    return {
        type: 'ConditionalExpression',
        expression,
        left,
        right,
    }
}


/**
 * 转换模板Text节点的AST为js AST节点
 * 处理Text节点（同时也会处理表达式节点）
 */
function transformTextNodeToJsAST(astNode: TemplateASTNode, context: TemplateASTContext) {

    if (astNode.type === 'Text' || astNode.type === 'Interpolation') {

        if (Array.isArray(astNode.content)) {
            if (astNode.content.every(v => typeof v === 'string')) {
                astNode.jsNode = createCallExpression({
                    type: 'Identifier',
                    name: '_createTextVNode',
                }, [
                    createStringLiteral((astNode.content as string[]).reduce((p: string, v: string) => {
                        return p + v
                    }, '')),
                ])
            }
            else {
                let expression: string = ''
                const len = astNode.content.length
                astNode.content.forEach((data, index) => {
                    if (typeof data === 'string') {

                        expression += `"${escapeJsString(data)}"`
                        if (index !== len - 1) {
                            expression += ' + '
                        }
                    }
                    else {
                        expression += `_toDisplayString(${escapeJsString(templateExpression(data.content, {
                            bindingMetadata: context.bindingMetadata,
                            scope: context.scope,
                        }))})`
                        if (index !== len - 1) {
                            expression += ' + '
                        }
                    }
                })
                // 文本节点，转换为文本节点的h函数调用
                astNode.jsNode = createCallExpression({
                    type: 'Identifier',
                    name: '_createTextVNode',
                }, [
                    createExpression(expression)
                ])
            }

        }
        else {
            // 文本节点，转换为文本节点的h函数调用
            astNode.jsNode = createCallExpression({
                type: 'Identifier',
                name: '_createTextVNode',
            }, [
                createStringLiteral(astNode.content as string || ''),
            ])
        }


    }


}

/**
 * 转换模板注释节点的AST为js AST节点
 * 处理注释节点
 */
function transformCommentNodeToJsAST(astNode: TemplateASTNode) {

    if (astNode.type === 'Comment') {
        // 注释节点，转换为一个函数调用：_createCommentVNode
        astNode.jsNode = createCallExpression({
            type: 'Identifier',
            name: '_createCommentVNode',
        }, [
            createStringLiteral(astNode.content as string || '')
        ])
    }


}


/**
 * 预处理元素节点的属性props，进行统一处理，例如例如v-xx指令、v-bind动态绑定、@xxx事件等，将其转换为统一的props格式
 * 其要优先于transformElementNodeToJsAST执行
 */
function transformElementNodeProps(astNode: TemplateASTNode) {

    if (astNode.type === 'Element' && astNode.props?.length) {

        const normalizationProps: NormalizationProps[] = []

        astNode.props.forEach(prop => {

            if (prop.name.startsWith('@') || prop.name.startsWith('v-on:')) {
                // 处理事件，这里仅简单处理事件名称
                normalizationProps.push({
                    type: 'EventHandler',
                    name: prop.name[0] === '@' ? prop.name.slice(1) : prop.name.slice(5),
                    value: prop.value.trim(),
                })
            }
            else if (prop.name.startsWith('v-bind:') || prop.name.startsWith(':')) {
                // 处理动态绑定
                const propName = prop.name[0] === ':' ? prop.name.slice(1) : prop.name.slice(7)
                normalizationProps.push({
                    type: 'DynamicBinding',
                    name: propName,
                    value: prop.value,
                })
            }
            else if (prop.name.startsWith('v-')) {
                const name = prop.name.slice(2)
                // 处理指令
                if (name === 'if') {
                    astNode.ifNode = true
                    astNode.ifExpressions = prop.value
                }
                else if (name === 'else') {
                    astNode.elseNode = true
                }
                else if (name === 'else-if') {
                    astNode.elseIfNode = true
                    astNode.ifExpressions = prop.value
                }
                else {
                    normalizationProps.push({
                        type: 'Directive',
                        name,
                        value: prop.value,
                    })
                }

            }
            else {
                // 普通属性
                normalizationProps.push({
                    type: 'Attribute',
                    name: prop.name,
                    value: prop.value,
                })
            }

        })
        astNode.normalizationProps = normalizationProps

    }

}

/**
 * 绑定for指令的动态作用域（基于作用域链考虑）
 */
function transformBindForDirectiveScope(astNode: TemplateASTNode, context: TemplateASTContext) {
    if (astNode.type === 'Element' && astNode.normalizationProps?.length) {

        const normalizationProps: NormalizationProps[] = astNode.normalizationProps

        const variables: string[] = []

        normalizationProps.filter(v => v.type === 'Directive' && v.name === 'for').map((forDirective) => {
            const { parameters } = templateForExpression(forDirective.value)

            variables.push(...parameters)

        })

        context.addScopeVariables(variables)

        return () => {
            context.removeScopeVariables()
        }


    }
}

function transformElementNodeToJsAST(astNode: TemplateASTNode, context: TemplateASTContext) {

    if (astNode.type === 'Element') {
        return function () {
            // 元素节点，转换为h函数调用
            const tagNameIdentifier = astNode.isComponent ? createIdentifier(astNode.tag!) : createStringLiteral(astNode.tag!)


            const childrenJSNodes: any[] = []
            if (Array.isArray(astNode.children)) {
                astNode.children.forEach(child => {
                    if (!child) {
                        return
                    }

                    /**
                     * 过滤掉else和else if节点，因为他们不应该作为子节点被渲染，而是应该和if节点进行合并处理
                     */
                    if (child.elseNode || child.elseIfNode) {
                        return
                    }

                    childrenJSNodes.push(child.jsNode!)
                })
            }

            /**
             * 处理属性props，如果存在属性，则作为h函数的第二个参数
             */
            let hasProps = !!astNode.normalizationProps
            let propsObject: Record<string, any> = {}
            // 指令参数
            let directives: any[] = []
            let forDirective: NormalizationProps | undefined
            if (hasProps) {
                astNode.normalizationProps?.forEach((prop) => {
                    switch (prop.type) {
                        case "Attribute":
                            if (prop.value === true) {
                                // 布尔属性的props
                                propsObject[prop.name] = createIdentifier(prop.value)
                            }
                            else {
                                propsObject[prop.name] = createStringLiteral(prop.value as string)
                            }
                            break;
                        case "EventHandler":
                            /**
                             * 函数处理要么是一个表达式，要么是一个函数定义
                             */
                            const eventHandler = templateEventHandler(prop.value, context.bindingMetadata, context.requestCacheIndex())
                            propsObject[`on${prop.name[0]!.toLocaleUpperCase() + prop.name.slice(1)}`] = createExpression(eventHandler.code)

                            break;
                        case "DynamicBinding":
                            propsObject[prop.name] = createExpression(templateExpression(prop.value, {
                                bindingMetadata: context.bindingMetadata,
                                scope: context.scope,
                            }))
                            break;
                        case "Directive":
                            if (prop.name === 'for') {
                                forDirective = prop
                            }
                            else {
                                // 指令比较特殊，他需要包装一个_resolveDirective来返回一个值。
                                directives.push(createArrayLiteral([
                                    createCallExpression({
                                        type: 'Identifier',
                                        name: '_resolveDirective',
                                    }, [
                                        createStringLiteral(prop.name as string),
                                    ]),
                                    createExpression(templateExpression(prop.value, {
                                        bindingMetadata: context.bindingMetadata,
                                        scope: context.scope,
                                    })),
                                ]))
                            }

                            break;
                    }

                })
            }

            const callExpressionArgs: any[] = []

            callExpressionArgs.push(tagNameIdentifier)
            if (hasProps) {
                callExpressionArgs.push(createObjectLiteral(propsObject))
            }

            /**
             * 如果只有一个文本或表达式节点的子节点，则直接作为字符串字面量
             */
            if (astNode.children?.length === 1 && (astNode.children[0]?.type === 'Text' || astNode.children[0]?.type === 'Interpolation')) {

                callExpressionArgs.push((childrenJSNodes[0] as CallExpression).arguments[0])

            }
            else {
                callExpressionArgs.push(createArrayLiteral(childrenJSNodes))
            }
            if (directives.length) {
                callExpressionArgs.push(createArrayLiteral(directives))
            }

            // 处理for节点，需要包装一个_renderList的调用。而不是普通的h函数调用
            if (forDirective) {

                const { source, parameters } = templateForExpression(forDirective.value)

                astNode.jsNode = createCallExpression(createIdentifier('_renderList'), [
                    // 第一个参数是数据源的表达式
                    createExpression(templateExpression(source, {
                        bindingMetadata: context.bindingMetadata,
                        scope: context.scope,
                    })),
                    // 第二个参数是一个箭头函数定义
                    {
                        type: 'FunctionDecl',
                        id: createIdentifier(''),
                        arrowFunction: true,
                        params: [
                            ...parameters.map(v => createIdentifier(v)),
                        ],
                        body: [
                            {
                                type: 'ReturnStatement',
                                return: createCallExpression(createIdentifier('h'), callExpressionArgs),
                            }
                        ],
                    },
                ])
            }
            else {
                astNode.jsNode = createCallExpression(createIdentifier('h'), callExpressionArgs)
            }


        }
    }
}

/**
 * 合并节点的子节点中相邻的文本节点或者表达式节点
 */
function mergeTextNode(astNode: TemplateASTNode) {

    const children = astNode.children

    if (Array.isArray(children)) {
        const resultChildren: TemplateASTNode[] = []
        let lastText: TemplateASTNode | null = null
        for (let i = 0; i < children.length; i++) {
            const child = children[i]!
            if (!lastText) {
                if (child.type === 'Text' || child.type === 'Interpolation') {
                    lastText = child
                }
                else {
                    resultChildren.push(child)
                }
            }
            else {
                if (child.type === 'Text' || child.type === 'Interpolation') {
                    Array.isArray(lastText.content) ?
                        lastText.content.push(child.content as string)
                        : (lastText.content = [lastText.content as string | ExpressionNode, child.content as string | ExpressionNode])
                }
                else {
                    resultChildren.push(lastText)
                    resultChildren.push(child)
                    lastText = null
                }
            }

        }
        if (lastText) {
            resultChildren.push(lastText)
        }
        astNode.children = resultChildren
    }

}

/**
 * 合并子节点中的v-if等节点
 * 该函数执行的时机在于，子节点完成了js AST的转换，但是节点自身还未完成js AST的转换，这样就可以在这里对v-if等节点进行合并处理
 */
function mergeIfNode(astNode: TemplateASTNode, context: TemplateASTContext) {

    /**
     * 递归处理v-if，生成jsAst
     */
    function dfs(index: number): any {

        const node = astNode.children![index]

        if (node) {
            if (node.elseIfNode) {
                return createConditionalExpression(
                    createExpression(templateExpression(node.ifExpressions!, {
                        bindingMetadata: context.bindingMetadata,
                        scope: context.scope,
                    })),
                    node.jsNode!,
                    dfs(index + 1),
                )
            }
            else if (node.elseNode) {
                return node.jsNode!
            }
            else {
                // 返回一个v-if的注释节点
                return createCallExpression({
                    type: 'Identifier',
                    name: '_createCommentVNode',
                }, [
                    createStringLiteral('v-if')
                ])
            }

        }
        else {
            // 返回一个v-if的注释节点
            return  createCallExpression({
                type: 'Identifier',
                name: '_createCommentVNode',
            }, [
                createStringLiteral('v-if')
            ])
        }

    }

    if (astNode.type === 'Element') {
        return function () {

            if (astNode.children) {

                let i = 0
                while (i < astNode.children.length) {
                    let node = astNode.children[i]
                    if (node?.ifNode) {
                        node.jsNode = createConditionalExpression(
                            createExpression(templateExpression(node.ifExpressions!, {
                                bindingMetadata: context.bindingMetadata,
                                scope: context.scope,
                            })),
                            node.jsNode!,
                            dfs(i + 1),
                        )
                    }
                    i++
                }

            }

        }
    }

}

/**
 * 处理Root根节点，将其转换为render函数声明
 */
function transformRootNodeToJsAST(astNode: TemplateASTNode) {
    if (astNode.type === 'Root') {
        return function () {
            /**
             * 处理根节点，转换为一个render函数定义
             * 暂时根节点只有一个子节点
             */
            astNode.jsNode = {
                type: 'FunctionDecl',
                id: createIdentifier('render'),
                params: [
                    createIdentifier('_ctx'),
                    createIdentifier('_cache'),
                    createIdentifier('$props'),
                    createIdentifier('$setup'),
                ],
                body: [
                    {
                        type: 'ReturnStatement',
                        return: astNode.children && astNode.children[0] ? astNode.children[0]!.jsNode : null,
                    }
                ],
            }
        }
    }
}


/**
 * 转换模板抽象语法树，js抽象语法树（js AST）
 */
function transform(templateAST: TemplateASTNode, bindingMetadata: any) {

    const context: TemplateASTContext = {
        currentNode: templateAST,
        childIndex: 0,
        parent: null,
        scope: [],
        bindingMetadata,
        cacheIndex: 0,
        addScopeVariables(variables: string[]) {
            context.scope.push(variables)
        },
        removeScopeVariables() {
            context.scope.pop()
        },
        requestCacheIndex() {
            return context.cacheIndex++
        },
        replaceNode(newNode: TemplateASTNode) {
            // 替换context中当前的节点为新节点
            const parent = context.parent!
            const index = context.childIndex
            parent.children![index] = newNode
            context.currentNode = newNode
        },
        removeNode() {
            // 删除当前的节点
            const parent = context.parent!
            const index = context.childIndex
            parent.children![index] = null
            context.currentNode = null
        },
        nodeTransforms: [
            // 测试的转换函数
            // function transformTextContext(astNode: TemplateASTNode, context: TemplateASTContext) {
            //     if (astNode.type === 'Text') {
            //         astNode.content = 'nodeTransforms：' + astNode.content
            //         console.log('transformTextContext', '进入');
            //         return () => {
            //             console.log('transformTextContext', '退出');
            //         }
            //     }
            // },
            // function transformText(astNode: TemplateASTNode, context: TemplateASTContext) {
            //     if (astNode.type === 'Text') {
            //         context.replaceNode({
            //             type: 'Element',
            //             tag: 'div',
            //         })
            //         console.log('transformText', '进入');
            //         return () => {
            //             console.log('transformText', '退出');
            //         }
            //     }
            // },
            // function removeH3(astNode: TemplateASTNode, context: TemplateASTContext) {
            //     if (astNode.type === 'Element' && astNode.tag === 'h3') {
            //         context.removeNode()
            //         console.log('removeH3', '进入');
            //         return () => {
            //             console.log('removeH3', '退出');
            //         }
            //     }
            // },

            /**
             * 一些预处理函数
             * 节点进入
             */
            mergeTextNode,
            transformElementNodeProps,
            transformBindForDirectiveScope,



            /**
             * 转换节点为js AST
             * 节点退出执行
             */
            transformCommentNodeToJsAST,
            transformTextNodeToJsAST,
            transformElementNodeToJsAST,
            transformRootNodeToJsAST,

            /**
             * 一些后处理函数，例如合并v-if等节点
             * 节点退出执行
             */
            mergeIfNode,

        ],
    }

    traverseNode(templateAST, context)



    return templateAST


}

// ----------------分割----------------

type generateContext = {
    code: string
    // 缩进
    currentIndent: number
    // 添加到code
    push: (str: string) => void
    // 换行并基于缩进添加空格
    newLine: () => void
    // 添加缩进
    indent: () => void
    // 退回缩进
    deIndent: () => void
}

function genNodeList(nodeList: JsAST[], context: generateContext) {
    const { push } = context
    nodeList.forEach((node, index) => {
        genNode(node, context)
        if (index < nodeList.length - 1) {
            push(', ')
        }
    })
}

function generateFunctionDecl(jsAST: FunctionDeclNode, context: generateContext) {
    const { push, newLine, indent, deIndent } = context

    // 函数声明
    const funcName = jsAST.id.name
    push(`function ${funcName} (`)
    // 参数
    genNodeList(jsAST.params, context)
    push(') {')
    indent()
    // 函数体
    jsAST.body.forEach(statement => {
        newLine()
        genNode(statement, context)
    })
    deIndent()
    if (jsAST.body.length) {
        newLine()
    }
    push('}')

}

function generateFunctionCall(jsAST: CallExpression, context: generateContext) {
    const { push } = context
    // 函数调用
    const calleeName = jsAST.callee.name
    push(`${calleeName}(`)
    genNodeList(jsAST.arguments, context)
    push(')')
}
function generateExpression(jsAST: Expression, context: generateContext) {
    const { push } = context
    push(jsAST.value)
}

function generateStringLiteral(jsAST: StringLiteral, context: generateContext) {
    const { push } = context
    push(`'${escapeJsString(jsAST.value)}'`)
}
function generateIdentifier(jsAST: IdentifierNode, context: generateContext) {
    const { push } = context
    push(jsAST.name)
}
function generateArrayLiteral(jsAST: ArrayLiteral, context: generateContext) {
    const { push, newLine, indent, deIndent } = context

    push('[')
    indent()
    jsAST.elements.forEach((element, index) => {
        newLine()
        genNode(element, context)
        if (index < jsAST.elements.length - 1) {
            push(',')
        }
    })
    deIndent()
    if (jsAST.elements.length) {
        newLine()
    }
    push(']')
}

function generateObjectLiteral(jsAST: ObjectLiteral, context: generateContext) {
    const { push, newLine, indent, deIndent } = context

    push('{')
    indent()
    const keys = Object.keys(jsAST.properties)
    keys.forEach((key, index) => {
        newLine()
        push(key)
        push(': ')
        genNode(jsAST.properties[key], context)
        if (index < keys.length - 1) {
            push(',')
        }
    })
    deIndent()
    if (keys.length) {
        newLine()
    }
    push('}')
}

function generateConditionalExpression(jsAST: ConditionalExpression, context: generateContext) {
    const { push, newLine, indent, deIndent } = context
    push('(')
    genNode(jsAST.expression, context)
    push(')')
    push(' ? ')
    genNode(jsAST.left, context)
    push(' : ')
    genNode(jsAST.right, context)
}

function generateReturnStatement(jsAST: ReturnStatement, context: generateContext) {
    const { push } = context
    push('return ')
    genNode(jsAST.return, context)
    push(';')
}

function genNode(jsAST: JsAST, context: generateContext) {
    const type = jsAST.type
    switch (type) {
        case 'FunctionDecl':
            generateFunctionDecl(jsAST, context)
            break;
        case 'StringLiteral':
            generateStringLiteral(jsAST, context)
            break;
        case 'Identifier':
            generateIdentifier(jsAST, context)
            break;
        case 'ArrayLiteral':
            generateArrayLiteral(jsAST, context)
            break;
        case 'FunctionCall':
            generateFunctionCall(jsAST, context)
            break;
        case 'ReturnStatement':
            generateReturnStatement(jsAST, context)
            break;
        case "Expression":
            generateExpression(jsAST, context)
            break;
        case "ObjectLiteral":
            generateObjectLiteral(jsAST, context);
            break;
        case "ConditionalExpression":
            generateConditionalExpression(jsAST, context);
            break;
    }
}


/**
 * 转换js AST到js代码字符串（即渲染函数代码）
 */
function generate(jsAST: JsAST): string {

    const context: generateContext = {
        code: '',
        currentIndent: 0,
        push(str: string) {
            context.code += str
        },
        newLine() {
            context.code += '\n' + '  '.repeat(context.currentIndent)
        },
        indent() {
            context.currentIndent = context.currentIndent + 1
        },
        deIndent() {
            context.currentIndent = context.currentIndent < 1 ? context.currentIndent : context.currentIndent - 1
        },
    }
    genNode(jsAST, context)
    return context.code

}

// ----------------分割----------------

/**
 * 编译器函数
 */
export function compile(template: string, context: {
    bindingMetadata: {
        [key: string]: 'props' | 'data' | 'scope'
    }
}) {
    // 1.解析模板字符串，生成抽象语法树
    const templateAST = parse(template)

    // 2.转换模板抽象语法树，生成js抽象语法树
    const jsAST = transform(templateAST, context.bindingMetadata)

    // 3.生成渲染函数代码
    return generate(jsAST.jsNode!)

}

// ----------------分割----------------

/**
 * 处理循环无限的问题
 */
function whileUnLimited () {
    let count = 0
    return {
        get count() {
            count++
            if (count > 1000) {
                console.error('循环异常')
                return false
            }
            return true
        }
    }
}

/**
 * 是否是字母
 */
const isAlpha = (char: string) => {
    return /[a-zA-Z]/.test(char)
}

/**
 * 是否是数字字符
 */
const isDigit = (char: string) => {
    return /[0-9]/.test(char)
}

/**
 * 工具方法，打印AST树
 */
function dump(ast: TemplateASTNode | null, indent = 0) {

    if (!ast) {
        console.log(`${'-'.repeat(indent)}null: null`)
        return
    }
    const desc = ast.type === 'Root' ? 'Root' : `${'-'.repeat(indent)}${ast.type}: ${ast.tag || ''}`
    console.log(desc);
    if (ast.children) {
        ast.children.forEach(child => dump(child, indent + 2))
    }

}

// ----------------分割----------------

/**
 * 测试tokenize函数
 */

const template = `<div v-bind:data="(1 + 2).toString()" v-highlight v-show="showList">
    this is div a&ltccbbb a&lt;ccbbb a&ltcc;bbb a&lx;bbb
    <h3 size="16 + 1" @click="clickHandle" disabled>thisH3 {{ (1 + 2).toString() }}</h3>
    <textarea> 'this' is "textarea",
    name is {{ name }} data </textarea>
    <!-- this is comment -->
    <p>Vue</p>
    <img src="https://www.baidu.com" alt="baidu" />
   
</div>`


// const ast: TemplateASTNode = parse(template)
//
// console.log('ast', ast)
// // dump(ast)
//
// const transformedAST = transform(ast)
//
// // dump(transformedAST)
//
// console.log('transformedAST', transformedAST.jsNode)
//
// const generatedCode = generate(transformedAST.jsNode!)
//
// console.log('generatedCode')
// console.log(generatedCode)

console.log('compile', compile(template, { bindingMetadata: { name: 'data', clickHandle: 'props'} }))


