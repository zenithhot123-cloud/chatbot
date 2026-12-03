
"""
Seed script to create the initial admin user.
Set ADMIN_PASSWORD (min 12 chars) and optional ADMIN_USERNAME in .env, then run:
    python seed_admin.py
"""
import asyncio
import os
from dotenv import load_dotenv

load_dotenv()

from database.db import session, eng
from users.model import User
from security.jwt import hash_password
from sqlalchemy import select

ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "admin")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "")


async def seed():
    if len(ADMIN_PASSWORD) < 12:
        raise RuntimeError(
            "ADMIN_PASSWORD must be set in environment/.env with at least 12 characters before seeding."
        )

    async with session() as db:
        result = await db.execute(select(User).where(User.username == ADMIN_USERNAME))
        if result.scalar_one_or_none():
            print(f"Admin user '{ADMIN_USERNAME}' already exists. Skipping.")
        else:
            admin = User(
                username=ADMIN_USERNAME,
                password_hash=hash_password(ADMIN_PASSWORD),
                userrole="admin",
            )
            db.add(admin)
            await db.commit()
            print(f"Admin user '{ADMIN_USERNAME}' created successfully.")
    await eng.dispose()


if __name__ == "__main__":
    asyncio.run(seed())
