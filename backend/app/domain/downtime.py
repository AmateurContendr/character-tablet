"""User-created downtime rules; these are not SRD exhaustion mechanics."""

WORK = ("Relax", "Training", "Crafting", "Potion brewing", "Hunting", "Research", "Other")
BONUS = ("Shopping", "Tavern", "Journaling", "Sorting inventory", "Other")
OVERTIME_EXHAUSTION = 3
RELAX_RECOVERY = 3
SLEEP_RECOVERY = 1


def exhaustion_after_day(level: int, action: str, overtime: str = "") -> int:
    level = max(0, level - RELAX_RECOVERY) if action == "Relax" else level
    if overtime:
        level += OVERTIME_EXHAUSTION
    return max(0, level - SLEEP_RECOVERY)


def disadvantage(level: int) -> bool:
    return level >= 3
