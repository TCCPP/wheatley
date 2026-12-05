import { strict as assert } from "assert";

import * as Discord from "discord.js";
import * as mongo from "mongodb";

import { capitalize } from "../../../../utils/strings.js";
import { unwrap } from "../../../../utils/misc.js";
import { M } from "../../../../utils/debugging-and-logging.js";
import { role_map } from "../../../../role-map.js";
import { wheatley_roles } from "../../roles.js";
import { ModerationComponent, ModerationDeniedError, duration_regex } from "./moderation-common.js";
import { CommandSetBuilder } from "../../../../command-abstractions/command-set-builder.js";
import {
    EarlyReplyMode,
    TextBasedCommandBuilder,
} from "../../../../command-abstractions/text-based-command-builder.js";
import { TextBasedCommand } from "../../../../command-abstractions/text-based-command.js";
import { moderation_entry, basic_moderation, basic_moderation_with_user } from "./schemata.js";
import { send_long_response_markdown_aware } from "../../../../utils/discord.js";

export default class Rolepersist extends ModerationComponent {
    private roles = role_map(
        this.wheatley,
        wheatley_roles.no_off_topic,
        wheatley_roles.no_suggestions,
        wheatley_roles.no_suggestions_at_all,
        wheatley_roles.no_reactions,
        wheatley_roles.no_threads,
        wheatley_roles.no_serious_off_topic,
        wheatley_roles.no_til,
        wheatley_roles.no_memes,
        wheatley_roles.no_voice,
    );

    get type() {
        return "rolepersist" as const;
    }

    get past_participle() {
        return "rolepersisted";
    }

    override get persist_moderation() {
        return true;
    }

    override async setup(commands: CommandSetBuilder) {
        await super.setup(commands);
        this.roles.resolve();

        commands.add(
            new TextBasedCommandBuilder("rolepersist", EarlyReplyMode.visible)
                .set_category("Moderation")
                .set_permissions(Discord.PermissionFlagsBits.ModerateMembers)
                .set_description("Rolepersist add/remove")
                .add_subcommand(
                    new TextBasedCommandBuilder("add", EarlyReplyMode.visible)
                        .set_description("Rolepersist user")
                        .add_user_option({
                            title: "user",
                            description: "User to rolepersist",
                            required: true,
                        })
                        .add_role_option({
                            title: "role",
                            description: "Role",
                            required: true,
                        })
                        .add_string_option({
                            title: "duration",
                            description: "Duration",
                            regex: duration_regex,
                            required: false,
                        })
                        .add_string_option({
                            title: "reason",
                            description: "Reason",
                            required: false,
                        })
                        .set_handler(
                            (
                                command: TextBasedCommand,
                                user: Discord.User,
                                role: Discord.Role,
                                duration: string | null,
                                reason: string | null,
                            ) =>
                                this.moderation_issue_handler(command, user, duration, reason, {
                                    type: this.type,
                                    role: role.id,
                                    role_name: role.name,
                                }),
                        ),
                )
                .add_subcommand(
                    new TextBasedCommandBuilder("remove", EarlyReplyMode.visible)
                        .set_description("Rolepersist remove user")
                        .add_user_option({
                            title: "user",
                            description: "User to rolepersist",
                            required: true,
                        })
                        .add_role_option({
                            title: "role",
                            description: "Role",
                            required: true,
                        })
                        .add_string_option({
                            title: "reason",
                            description: "Reason",
                            required: false,
                        })
                        .set_handler(
                            (
                                command: TextBasedCommand,
                                user: Discord.User,
                                role: Discord.Role,
                                reason: string | null,
                            ) => this.moderation_revoke_handler(command, user, reason, { role: role.id }),
                        ),
                ),
        );

        const aliases = {
            noofftopic: "no_off_topic",
            nosuggestions: "no_suggestions",
            nosuggestionsatall: "no_suggestions_at_all",
            noreactions: "no_reactions",
            nothreads: "no_threads",
            noseriousofftopic: "no_serious_off_topic",
            notil: "no_til",
            nomemes: "no_memes",
            novoice: "no_voice",
        } as const;

        for (const [command, role] of Object.entries(aliases)) {
            commands.add(
                new TextBasedCommandBuilder(command, EarlyReplyMode.visible)
                    .set_category("Moderation")
                    .set_alias_of("rolepersist add")
                    .set_permissions(Discord.PermissionFlagsBits.ModerateMembers)
                    .set_description(`${capitalize(role).replace("_", " ")}`)
                    .add_user_option({
                        title: "user",
                        description: "User to rolepersist",
                        required: true,
                    })
                    .add_string_option({
                        title: "duration",
                        description: "Duration",
                        regex: duration_regex,
                        required: false,
                    })
                    .add_string_option({
                        title: "reason",
                        description: "Reason",
                        required: false,
                    })
                    .set_handler(
                        async (
                            command: TextBasedCommand,
                            user: Discord.User,
                            duration: string | null,
                            reason: string | null,
                        ) =>
                            await this.moderation_issue_handler(command, user, duration, reason, {
                                type: this.type,
                                role: this.roles[role].id,
                                role_name: this.roles[role].name,
                            }),
                    ),
            );
        }

        commands.add(
            new TextBasedCommandBuilder("wlistpersistableroles", EarlyReplyMode.none)
                .set_category("Admin utilities")
                .set_permissions(Discord.PermissionFlagsBits.Administrator)
                .set_description("List which roles can be persisted")
                .set_handler(this.list_persistable_roles.bind(this)),
        );
    }

    is_persistable(role: Discord.Role) {
        const everyone = this.wheatley.guild.roles.everyone;
        return (
            everyone.permissions.has(role.permissions, false) &&
            !this.wheatley.guild.channels.cache.some(
                channel =>
                    "permissionOverwrites" in channel &&
                    !channel.permissionsFor(everyone, false).has(channel.permissionsFor(role, false), false),
            )
        );
    }

    override async verify_moderation(issuer: Discord.GuildMember, basic_moderation_info: basic_moderation) {
        assert(basic_moderation_info.type === "rolepersist");
        const role = unwrap(this.wheatley.guild.roles.cache.get(basic_moderation_info.role));
        if (role.position >= issuer.roles.highest.position) {
            throw new ModerationDeniedError("Cannot persist a role at or above your highest role");
        }
        if (!this.is_persistable(role)) {
            throw new ModerationDeniedError("Cannot persist roles with permissions beyond the everyone role");
        }
    }

    async apply_moderation(entry: moderation_entry) {
        assert(entry.type == this.type);
        M.info(`Applying rolepersist to ${entry.user_name}`);
        if (this.dummy_rounds) {
            return;
        }
        // for a role that no longer exists
        if (entry.role === "") {
            return;
        }
        const member = await this.wheatley.try_fetch_guild_member(entry.user);
        if (member) {
            try {
                await member.roles.add(entry.role);
                if (entry.role === this.roles.no_voice.id) {
                    await member.voice.disconnect();
                }
            } catch (e) {
                if (e instanceof Discord.DiscordAPIError && e.code === 10011) {
                    this.wheatley.critical_error("Unknown role in rolepersist apply_moderation", e);
                    return; // Unknown Role - nop
                } else {
                    throw e;
                }
            }
        }
    }

    async remove_moderation(entry: mongo.WithId<moderation_entry>) {
        assert(entry.type == this.type);
        M.info(`Removing rolepersist from ${entry.user_name}`);
        if (this.dummy_rounds) {
            return;
        }
        // for a role that no longer exists
        if (entry.role === "") {
            return;
        }
        const member = await this.wheatley.try_fetch_guild_member(entry.user);
        if (member) {
            try {
                await member.roles.remove(entry.role);
            } catch (e) {
                if (e instanceof Discord.DiscordAPIError && e.code === 10011) {
                    return; // Unknown Role - nop
                } else {
                    throw e;
                }
            }
        }
    }

    async is_moderation_applied_in_discord(moderation: basic_moderation_with_user) {
        assert(moderation.type == this.type);
        if (moderation.role === "") {
            return false;
        }
        const member = await this.wheatley.try_fetch_guild_member(moderation.user);
        if (member) {
            return member.roles.cache.filter(role => role.id == moderation.role).size > 0;
        }
        return false;
    }

    async list_persistable_roles(command: TextBasedCommand) {
        const [persistable, non_persistable] = this.wheatley.guild.roles.cache
            .sorted((a, b) => b.position - a.position)
            .partition(role => this.is_persistable(role));
        await send_long_response_markdown_aware(
            command,
            [
                `Persistable: ${persistable.map(role => `${role}`).join(", ")}`,
                `Non-persistable: ${non_persistable.map(role => `${role}`).join(", ")}`,
            ].join("\n"),
        );
    }
}
