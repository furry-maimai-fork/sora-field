// public/mods/builtin/sora-field/client.mjs
// Sora 星河背景（自 Folia 社区版 sora 像素级移植）：GL_POINTS 星空，150 颗星点
// 随时间漂移、闪烁，约一成染主题强调色；白天白底黑夜黑底。裸 WebGL 实现，
// 零 vendor（Folia 社区版那边的 twgl.js 只是一层薄封装）。纯渲染端，无权限。

/** @typedef {import('../../../mods/folium').FoliumClientApi} Folium */

import { mountSora } from './stage.mjs';

const settings = [
    {
        key: 'blank',
        type: 'boolean',
        label: { 'zh-CN': '纯色', en: 'Blank' },
        description: {
            'zh-CN': '只留底色、不画星星（保留昼夜底色切换）',
            en: 'Keep only the day/night base colour, no stars',
        },
        defaultValue: false,
    },
];

/** @param {Folium} folium */
export default function activate(folium) {
    folium.registries.backgrounds.register({
        id: 'sora',
        label: { 'zh-CN': '星河', en: 'Sora' },
        // 与 Folia 社区版的排序一致（sora 50 · particles 55 · sonic 58）。
        order: 50,
        mount: (container, ctx) => mountSora(container, ctx),
        settings,
    });
}
