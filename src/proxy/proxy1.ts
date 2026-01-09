

const obj = {
    id: 1,
    user: {
        name: '123',
        age: 13,
    }
}

const objProxy = new Proxy(obj, {
    get(target, key) {
        console.log(`Getting property ${String(key)}`);
        return target[key as keyof typeof target];
    }
})

console.log('objProxy', objProxy)

console.log('objProxy.id', objProxy.id)
console.log('objProxy.user', objProxy.user)
