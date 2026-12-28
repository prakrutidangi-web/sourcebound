from pydantic import PostgresDsn
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Read from environment variables. A missing or invalid value stops startup."""

    # Keeps a bad value, which might contain a password, out of the error message.
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    database_url: PostgresDsn
