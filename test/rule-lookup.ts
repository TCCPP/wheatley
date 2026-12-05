import { describe, expect, test } from "vitest";

import * as fs from "fs";

import { parse_article, WIKI_ARTICLES_PATH } from "../src/modules/wheatley/components/wiki.js";
import { extract_rules } from "../src/modules/wheatley/components/rule-lookup.js";

function rules_from(content: string) {
    const [article] = parse_article(null, content, str => str);
    return extract_rules(article);
}

describe("extract rules", () => {
    test("real rules.md", () => {
        const rules = rules_from(fs.readFileSync(`${WIKI_ARTICLES_PATH}/meta/rules.md`, { encoding: "utf-8" }));
        expect(rules.size).toBe(10);
        expect(rules.get(0)).toMatch(/^Treat your peers/);
        expect(rules.get(7)).toMatch(/^Don't post AI-generated/);
        expect(rules.get(9)).toMatch(/^We do not allow job advertisements/);
    });

    test("only top-level lines in the rules sections count, indented lines belong to the rule above", () => {
        const rules = rules_from(
            [
                "# Rules",
                "## **__Rules__**",
                "\u200B0. Zero",
                "  1. Nested",
                "  - Bullet",
                "1. One",
                "## **__Rules (continued)__**",
                "2. Two",
                "## **__Remember__**",
                "0. Other",
            ].join("\n"),
        );
        expect(rules).toEqual(
            new Map([
                [0, "Zero\n  1. Nested\n  - Bullet"],
                [1, "One"],
                [2, "Two"],
            ]),
        );
    });
});
