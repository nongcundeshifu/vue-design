
import recast from 'recast'

export type BindingType = 'data' | 'props'
export type BindingMetadata = {
    [key: string]: BindingType
}


/**
 * 解析setup脚本内容
 * 1. 将setup中的代码封装到一个对象的setup函数中
 * 2. 移除setup中的import语句，放在body顶层
 */
export function compilerScript(scriptContent: string, context: {
    name: string
}): {
    code: string
    bindingMetadata: BindingMetadata
} {

    // 用来确定该setup中暴露的变量，例如返回的数据、props等，用来给模板使用
    const bindingMetadata: BindingMetadata = {}

    const scriptAST = recast.parse(scriptContent)

    console.log(scriptAST)

    const importDeclaration: any[] = []
    const importIdentifiers: any[] = []

    const b = recast.types.builders

    /**
     * 处理props
     * defineProps的第一个参数，它是一个数组或者对象，如果有的话
     */
    let definePropsParams: any

    recast.visit(scriptAST, {
        // 处理script中的import
        visitImportDeclaration(path): any {
            console.log('import', path)
            importDeclaration.push(path.value)

            path.value.specifiers.forEach((specifier: any) => {
                importIdentifiers.push(specifier.local)
            })

            path.prune()
            return false
        },
        // 处理defineProps宏
        visitCallExpression(path): any {

            if (path.value.callee.name === 'defineProps') {
                console.log('defineProps ', path)
                definePropsParams = path.value.arguments[0]
                path.replace(b.identifier('__props'))
            }
            return false
        },
    })

    /**
     * 处理defineEmits
     */
    let defineEmitsParams: any

    recast.visit(scriptAST, {
        // 处理defineEmits宏
        visitCallExpression(path): any {

            if (path.value.callee.name === 'defineEmits') {
                console.log('defineEmits ', path)
                defineEmitsParams = path.value.arguments[0]
                path.replace(b.identifier('__emit'))
            }
            return false
        },
    })



    // setup上下文参数的对象解构属性，Pattern代表解构模式
    const setupContextParamsPatternProperties: any[] = []
    const setupParams: any[] = [
        b.identifier('__props'),
    ]

    if (defineEmitsParams) {
        const emitProperty = b.objectProperty(b.identifier('emit'), b.identifier('__emit'))
        emitProperty.shorthand = true
        setupContextParamsPatternProperties.push(emitProperty)
    }


    if (setupContextParamsPatternProperties.length) {
        // 添加对象解构参数
        setupParams.push(b.objectPattern(setupContextParamsPatternProperties))
    }

    const setupFn = b.functionExpression(null, setupParams, b.blockStatement(scriptAST.program.body as any), false, false)



    const setupFnReturnObjectProperties: any[] = []
    // setup是否存在返回
    let hasReturnStatement = false



    // 处理setup函数的返回：找到所有变量声明和函数声明
    recast.visit(setupFn, {
        visitReturnStatement(): any {
            hasReturnStatement = true
            return false
        },
        visitFunctionDeclaration(path): any {
            console.log('visitFunctionDeclaration', path)
            Reflect.set(bindingMetadata, path.value.id.name, 'data')
            setupFnReturnObjectProperties.push(
                b.objectProperty(
                    path.value.id,
                    path.value.id,
                )
            )
            return false
        },
        visitVariableDeclaration(path): any {
            console.log('visitVariableDeclaration', path)
            if (path.value.kind === 'const') {
                // 静态的

                path.value.declarations.forEach((declarator: any) => {
                    if (declarator.id.name !== 'props') {
                        Reflect.set(bindingMetadata, declarator.id.name, 'data')
                        setupFnReturnObjectProperties.push(
                            b.objectProperty(
                                declarator.id,
                                declarator.id,
                            )
                        )
                    }
                })
            }
            if (path.value.kind === 'var' || path.value.kind === 'let') {
                // 动态的
                path.value.declarations.forEach((declarator: any) => {
                    if (declarator.id.name !== 'props') {
                        Reflect.set(bindingMetadata, declarator.id.name, 'data')
                        setupFnReturnObjectProperties.push(
                            b.objectMethod(
                                'get',
                                declarator.id,
                                [],
                                b.blockStatement([
                                    b.returnStatement(declarator.id)
                                ]),
                            )
                        )
                        setupFnReturnObjectProperties.push(
                            b.objectMethod(
                                'set',
                                declarator.id,
                                [b.identifier('v')],
                                b.blockStatement([
                                    b.expressionStatement(b.assignmentExpression('=', declarator.id, b.identifier('v'))),
                                ]),
                            )
                        )
                    }
                })
            }
            return false
        }
    })
    // 处理setup函数的返回：import导入
    importIdentifiers.forEach((identifier: any) => {
        Reflect.set(bindingMetadata, identifier.name, 'data')
        setupFnReturnObjectProperties.push(
            b.objectProperty(
                identifier,
                identifier,
            )
        )
    })

    if (!hasReturnStatement) {
        // 如果没有return语句，则添加一个return语句，返回收集到的属性
        setupFn.body.body.push(b.returnStatement(b.objectExpression(setupFnReturnObjectProperties)))
    }

    /**
     * 处理bindingMetadata
     * 收集props，以便模板使用
     */
    if (definePropsParams) {
        console.log('definePropsParams', definePropsParams)
        recast.visit(definePropsParams, {
            visitObjectExpression(path): any {
                path.value.properties.forEach((declarator: any) => {
                    Reflect.set(bindingMetadata, declarator.key.name, 'props')
                })
                return false
            },
            /**
             * 处理数组，仅支持字符串数组
             * 例如：defineProps(['foo', 'bar'])
             */
            visitArrayExpression(path): any {
                path.value.elements.forEach((declarator: any) => {
                    if (declarator.type === 'Literal') {
                        Reflect.set(bindingMetadata, declarator.value, 'props')
                    }
                })
                return false
            }
        })
    }


    /**
     * 移除setupFn中的无意义语法，例如单个标识符、字面量等
     * defineProps宏可能没有赋值，所以上面替换后可能存在这种情况
     */
    recast.visit(setupFn, {
        visitExpressionStatement(path): any {
            if (path.value.expression.type === 'Identifier' || path.value.expression.type === 'Literal') {
                path.prune()
                return false
            }
            this.traverse(path)
        }
    })


    const exportObjectProperties: recast.types.namedTypes.ObjectProperty[] = [
        b.objectProperty(b.identifier('_name'), b.literal(context.name)),
        b.objectProperty(b.identifier('setup'), setupFn)
    ]

    if (definePropsParams) {
        exportObjectProperties.push(b.objectProperty(b.identifier('props'), definePropsParams))
    }
    if (defineEmitsParams) {
        exportObjectProperties.push(b.objectProperty(b.identifier('emits'), defineEmitsParams))
    }
    // 定义setup对象
    const setup = b.variableDeclaration('const', [b.variableDeclarator(b.identifier('__sfc__'), b.objectExpression(exportObjectProperties))])


    // 合并所有部分
    const program = b.program([
        ...importDeclaration,
        setup,
    ])


    console.log('setupFn', setupFn)
    console.log(recast.print(program).code)
    console.log('bindingMetadata', bindingMetadata)

    return {
        code: recast.print(program).code,
        bindingMetadata,
    }

}

const scriptContent = `
    import { ref } from '@/src/design/responsiveObjects/responsive-object-6.ts'
    import vue from 'vue'
    import * as vueFrame from 'vue'
    import { ref as vueRef } from 'vue'
    
    const props = defineProps({
        title: String,
    })
    const emit = defineEmits(['change'])
    
    const count = ref(0)
    
    const add = () => {
        count.value++
    }
    
    function test() {
        console.log('test function')
    }
    
    let name = 'zhou'
    
`

compilerScript(scriptContent, {
    name: 'TestComponent',
})
