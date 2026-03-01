
import HelloWorld from "../components/HelloWorld.vum";
import {renderer} from "../renderer/renderer-9.ts";

export function init() {
    const container = document.getElementById('renderer-test')
    console.log(HelloWorld)
    renderer.render({
        type: HelloWorld,
    }, container)
}

