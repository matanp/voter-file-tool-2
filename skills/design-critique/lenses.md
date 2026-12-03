# Lenses

One critic per lens, each told only its own lens. Paste the lens's block into the brief's `{lens}` slot, verbatim.

## Interaction

```text
Lens: interaction. Do a cognitive walkthrough of the flow, step by step, asking at each step:
1. Will the user be trying to do this step? (Does the screen make the goal of this step obvious?)
2. Will they notice the control that does it?
3. Will they connect that control with what they want?
4. After acting, will they see that it worked and what to do next?
Then check the flow against Nielsen's heuristics: visibility of status, match with the real world, user control,
consistency, error prevention, recognition over recall, efficiency, minimalist design, error recovery, help.
Count the steps the flow takes and say which could be cut.
```

## Visual

```text
Lens: visual hierarchy and layout. What does the eye land on first on each screen, and is that the thing the user
needs? Check grouping, alignment, density (rows per screen), type scale, colour used only for meaning, and
consistency between screens of the flow and with the reference look the brief names, if any. At the phone width,
check what is above the fold and whether anything overflows, truncates or crowds.
```

## Content

```text
Lens: content and labels. Read every heading, label, button, status, count, empty state and message as the user
would. Flag jargon, terms that change between screens for the same thing, labels that don't say what will happen,
numbers without units or scope ("weight 128.5" of what?), text the user has to read twice, and actions that
don't say whether they act now or ask someone else (does "Submit" add the member, or send a request?). Use the domain's own
words (CONTEXT.md's glossary, as the brief gives it) as the yardstick: a term of art the user knows is fine; a term
the app made up is not. Propose the replacement wording.
```

## Accessibility

```text
Lens: accessibility, against the level the brief names. Your evidence: the axe reports (`*.axe.json`, automated
WCAG rule violations, whole page), the ARIA snapshots (`*.aria.yml`), the target measurements (`*.targets.json`,
controls under 24×24 on screen, with WCAG 2.5.8's spacing test) and the screenshots. Use axe for contrast and
other rule checks; cite the rule id and target. From the ARIA snapshots: every control has a name that says what it
does, headings form an outline that matches what you see, landmarks exist, status and counts are exposed as text,
the reading order matches the visual order; cite the snapshot line. The snapshots leave out `aria-current` and
false states (`expanded=false`, `selected=false`): a state missing from a snapshot isn't evidence it's missing
from the page; list it under Unspecified. Target size: cite `*.targets.json` (44 preferred for primary actions);
a target there with `spacingPasses: true` meets 2.5.8. From the screenshots: meaning carried by colour alone.
Contrast or size you judge only by eye is "suspect": say so. Focus and keyboard
order aren't captured: list what you'd test, under Unspecified.
```

## Domain

```text
Lens: domain expert. You have run a county Democratic committee's paperwork for years: election districts (EDs),
seats, petitions, designations, resignations, weighted votes. Ask of each screen: does it match how the committee
process actually works? Would you trust these numbers enough to act on them? Is the thing you'd check next one tap
away ("act where you look")? What would a Leader or an Admin misread, and what would that cost them? Flag
anything missing that the process needs at this moment of the flow.
```
