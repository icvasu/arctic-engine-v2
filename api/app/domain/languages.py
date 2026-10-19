"""The one language list (code -> display name). Used for validation and served at /meta/languages."""

from app.errors import ValidationFailed

LANGUAGES: dict[str, str] = {
    "en": "English",
    "hi": "Hindi",
    "bn": "Bengali",
    "te": "Telugu",
    "mr": "Marathi",
    "ta": "Tamil",
    "ur": "Urdu",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ml": "Malayalam",
    "or": "Odia",
    "pa": "Punjabi",
    "as": "Assamese",
    "mai": "Maithili",
    "sat": "Santali",
    "ks": "Kashmiri",
    "ne": "Nepali",
    "sd": "Sindhi",
    "kok": "Konkani",
    "doi": "Dogri",
    "mni": "Manipuri",
    "brx": "Bodo",
    "sa": "Sanskrit",
    "bho": "Bhojpuri",
    "raj": "Rajasthani",
}


def check_languages(codes: list[str]) -> list[str]:
    unknown = [c for c in codes if c not in LANGUAGES]
    if unknown:
        raise ValidationFailed(f"Unknown language codes: {', '.join(unknown)}", unknown=unknown)
    return codes
