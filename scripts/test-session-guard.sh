#!/bin/sh
#
# Verifies the session guards in .githooks/commit-msg against the values they have to get right.
#
# Run it after touching those case statements:
#
#     sh scripts/test-session-guard.sh
#
# It runs the real guards, not a copy: the pattern assignments and case statements are read out of
# the hook and evaluated with `git interpret-trailers` pointed at a throwaway message file. So this
# exercises the hook's own code path, and a guard that passes here is the guard that runs on a
# commit. A second copy of the patterns in this file could drift from the hook and keep reporting
# green.
#
# It needs a git repository for `git interpret-trailers` to run in, which is why it says so rather
# than failing obscurely when it is run from a directory that is not one.

set -u

HOOK=".githooks/commit-msg"
TMP_DIR=".git/session-guard-test"

if [ ! -f "$HOOK" ]; then
    echo "not found: $HOOK -- run this from the repository root" >&2
    exit 1
fi

if ! git rev-parse --git-dir >/dev/null 2>&1; then
    echo "not a git repository -- run this from the repository root" >&2
    exit 1
fi

# The guards: from the UUID assignment down to the commit-msg check banner.
guard=$(sed -n '/^UUID=/,/^# --- Check the message/p' "$HOOK" | sed '$d')

if [ -z "$guard" ]; then
    echo "could not find the session guards in $HOOK" >&2
    echo "expected a block starting at UUID= and ending before '# --- Check the message'" >&2
    exit 1
fi

rm -rf "$TMP_DIR"
mkdir -p "$TMP_DIR"
MSG_FILE="$TMP_DIR/message"
failures=0
checks=0

# want_stamped <var_name> <trailer_key> <yes|no> <value>
#
# Clears all three session variables so the surrounding shell cannot leak into the test, sets only
# the variable under test, runs the real guard against a throwaway message, and reads the result
# back out of the file git wrote.
want_stamped() {
    var_name="$1"
    trailer_key="$2"
    expected="$3"
    value="$4"

    printf 'subject: a valid conventional subject\n\nA body.\n' >"$MSG_FILE"

    CLAUDE_CODE_SESSION_ID=""
    CFPOC_SESSION_ID=""
    ANTIGRAVITY_CONVERSATION_ID=""

    case "$var_name" in
    CLAUDE_CODE_SESSION_ID) CLAUDE_CODE_SESSION_ID="$value" ;;
    CFPOC_SESSION_ID) CFPOC_SESSION_ID="$value" ;;
    ANTIGRAVITY_CONVERSATION_ID) ANTIGRAVITY_CONVERSATION_ID="$value" ;;
    *)
        echo "unknown session variable: $var_name" >&2
        exit 1
        ;;
    esac

    # shellcheck disable=SC2086
    eval "$guard"

    checks=$((checks + 1))

    if grep -q "^${trailer_key}: " "$MSG_FILE"; then
        stamped=yes
    else
        stamped=no
    fi

    if [ "$stamped" = "$expected" ]; then
        printf '  ok       %-28s %-38s %s\n' "$var_name" "[$value]" "$stamped"
    else
        printf '  FAILED   %-28s %-38s got %s, wanted %s\n' "$var_name" "[$value]" "$stamped" "$expected"
        failures=$((failures + 1))
    fi
}

# The values below are checked by shape, not spelled, so cspell is told to skip them here rather than
# being given a dictionary entry per fake id. A word added to project-words.txt for a test fixture
# would outlive the fixture.
#
# The directive is a `#` comment because this is a shell script: `//` is a directory path here, and
# cspell reads its own directive syntax out of whatever comment syntax the file already uses.
# cspell:ignore Wqgrkgi sesf abcdef deadbeef

echo "CFPOC_SESSION_ID (OpenCode-Session) must stamp:"
want_stamped CFPOC_SESSION_ID OpenCode-Session yes "ses_f07f7ce68ffe8E1Wqgrkgi4Snv"
want_stamped CFPOC_SESSION_ID OpenCode-Session yes "ses_abc"
want_stamped CFPOC_SESSION_ID OpenCode-Session yes "ses_0"
want_stamped CFPOC_SESSION_ID OpenCode-Session yes "ses_A-Z_09"

echo
echo "CFPOC_SESSION_ID (OpenCode-Session) must not stamp:"
want_stamped CFPOC_SESSION_ID OpenCode-Session no ""
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses_"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "sesf_abc"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "prefix_ses_abc"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses abc"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses_abc def"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses_abc;echo pwned"
want_stamped CFPOC_SESSION_ID OpenCode-Session no 'ses_abc$HOME'
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses_abc|nc"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "abc123"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "SES_abc"
want_stamped CFPOC_SESSION_ID OpenCode-Session no "ses.abc"

echo
echo "CLAUDE_CODE_SESSION_ID (Claude-Resume) must stamp:"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume yes "12345678-1234-5678-9abc-def012345678"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume yes "DEADBEEF-1234-5678-9ABC-DEF012345678"

echo
echo "CLAUDE_CODE_SESSION_ID (Claude-Resume) must not stamp:"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no ""
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no "12345678-1234-5678-9abc-def01234567"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no "12345678-1234-5678-9abc-def0123456789"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no "12345678-1234-5678-9abg-def012345678"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no "ses_f07f7ce68ffe8E1Wqgrkgi4Snv"
want_stamped CLAUDE_CODE_SESSION_ID Claude-Resume no "12345678-1234-5678-9abc-def012345678;id"

echo
echo "ANTIGRAVITY_CONVERSATION_ID (Antigravity-Conversation) must stamp:"
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation yes "f6c9701b-65c5-4d63-b81d-1e43d954c76b"
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation yes "ABCDEF01-2345-6789-ABCD-EF0123456789"

echo
echo "ANTIGRAVITY_CONVERSATION_ID (Antigravity-Conversation) must not stamp:"
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation no ""
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation no "not-a-uuid"
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation no "f6c9701b-65c5-4d63-b81d-1e43d954c76"
want_stamped ANTIGRAVITY_CONVERSATION_ID Antigravity-Conversation no "f6c9701b-65c5-4d63-b81d-1e43d954c76b extra"

rm -rf "$TMP_DIR"

echo
if [ "$failures" -gt 0 ]; then
    echo "$failures of $checks checks failed"
    exit 1
fi

echo "all $checks checks passed"
