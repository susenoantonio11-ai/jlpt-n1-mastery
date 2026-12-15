import requests
from .config import settings

def send_callback(payload: dict):
    headers = {
        "Authorization": f"Bearer {settings.manabi_callback_token}",
        "Content-Type": "application/json",
    }
    response = requests.post(
        settings.manabi_callback_url,
        json=payload,
        headers=headers,
        timeout=(15, 60),
    )
    response.raise_for_status()
