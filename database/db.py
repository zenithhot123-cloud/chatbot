from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker,AsyncSession
from dotenv import load_dotenv
from sqlalchemy.orm import DeclarativeBase
import os 

load_dotenv()

eng = create_async_engine(os.getenv("DATABASE_URL"), echo=False, future=True, pool_pre_ping=True)
session = async_sessionmaker(bind=eng, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass

async def get_db():
    async with session() as db:
        yield db
