import { strict as assert } from "assert";

import * as Discord from "discord.js";

import { BotComponent } from "../../../bot-component.js";
import { CommandSetBuilder } from "../../../command-abstractions/command-set-builder.js";
import { EarlyReplyMode, TextBasedCommandBuilder } from "../../../command-abstractions/text-based-command-builder.js";
import { TextBasedCommand } from "../../../command-abstractions/text-based-command.js";
import { colors } from "../../../common.js";
import { unwrap } from "../../../utils/misc.js";
import Wiki, { WikiArticle } from "./wiki.js";
import { RULES_ARTICLE } from "./rules.js";

const invisible_characters = /[\u200B-\u200D\uFEFF]/g;
// Not applied to trimmed lines, so indented numbered sub-items are never mistaken for rules
const numbered_line = /^(\d+)\.\s+(.*)$/;
const rules_sections = new Set(["Rules", "Rules (continued)"]);

// Section headings are written like **__Rules__**, so formatting is stripped before comparing. Zero-width characters
// are stripped because rules.md puts one before "0." to stop discord from rendering it as a list. Indented lines, e.g.
// sub-bullets, belong to the rule above them.
export function extract_rules(article: WikiArticle) {
    const rules = new Map<number, string>();
    for (const field of article.fields.filter(field => rules_sections.has(field.name.replace(/[*_]/g, "").trim()))) {
        let current_rule: number | null = null;
        for (const line of field.value.replace(invisible_characters, "").split("\n")) {
            const match = line.match(numbered_line);
            if (match) {
                current_rule = parseInt(match[1]);
                rules.set(current_rule, match[2]);
            } else if (current_rule !== null && /^\s+\S/.test(line)) {
                rules.set(current_rule, `${unwrap(rules.get(current_rule))}\n${line}`);
            } else {
                current_rule = null;
            }
        }
    }
    return rules;
}

export default class RuleLookup extends BotComponent {
    static override get is_freestanding() {
        return true;
    }

    private rules = new Map<number, string>();

    override async setup(commands: CommandSetBuilder) {
        commands.add(
            new TextBasedCommandBuilder("rule", EarlyReplyMode.none)
                .set_category("References")
                .set_description("Look up a server rule by number")
                .add_number_option({
                    title: "number",
                    description: "Rule number",
                    required: true,
                })
                .set_handler(this.rule.bind(this)),
        );
    }

    // Wiki articles are loaded in Wiki.setup, which may run after this component's setup
    override async on_ready() {
        const wiki = unwrap(this.wheatley.components.get("Wiki")) as Wiki;
        this.rules = extract_rules(unwrap(wiki.articles[RULES_ARTICLE]));
        assert(this.rules.size > 0, "No rules found in the rules article");
    }

    async rule(command: TextBasedCommand, number: number) {
        const text = this.rules.get(number);
        if (text === undefined) {
            await command.reply({
                embeds: [
                    new Discord.EmbedBuilder()
                        .setColor(colors.red)
                        .setDescription(
                            `Invalid rule number. Please pick a number between 0 and ${this.rules.size - 1}.`,
                        ),
                ],
                ephemeral_if_possible: true,
            });
        } else {
            await command.reply({
                embeds: [
                    new Discord.EmbedBuilder()
                        .setColor(colors.wheatley)
                        .setTitle(`Rule ${number}`)
                        .setDescription(text),
                ],
            });
        }
    }
}
