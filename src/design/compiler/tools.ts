/**
 * 处理字符串中带有换行等特殊字符的问题，先转义再拼接
 */
export function escapeJsString(str: any) {
    if (typeof str !== 'string') {
        debugger
        throw new TypeError('escapeJsString str is not string')
    }
    return str
        .replace(/\\/g, '\\\\')
        .replace(/'/g, '\\\'')
        .replace(/"/g, '\\"')
        .replace(/`/g, '\\`') // 转义反引号（适配模板字符串包裹）
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t');
}
