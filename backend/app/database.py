import os
from motor.motor_asyncio import AsyncIOMotorClient

client = AsyncIOMotorClient(os.getenv('MONGO_URL', 'mongodb://localhost:27017'), serverSelectionTimeoutMS=2500)
db = client[os.getenv('DB_NAME', 'powercast_bd')]

async def ping_db():
    try:
        await client.admin.command('ping')
        return True
    except Exception:
        return False
