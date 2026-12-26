package dev.expense.tracker.sync

import androidx.room.*
import kotlinx.coroutines.flow.Flow

// A page is the unit returned by the Worker. Replace it as a unit, including deletions.
@Entity(primaryKeys = ["owner", "key", "page"])
data class Cache(val owner: String, val key: String, val page: Int, val json: String)

@Entity(primaryKeys = ["owner", "id"])
data class Change(
    val owner: String, val id: String, val description: String, val body: String,
    val target: String? = null, val problem: String? = null,
)

@Entity
class InboxRecord(@PrimaryKey val owner: String, val sealed: ByteArray)

val inboxMigration = object : androidx.room.migration.Migration(1, 2) {
    override fun migrate(db: androidx.sqlite.db.SupportSQLiteDatabase) {
        db.execSQL("CREATE TABLE InboxRecord (owner TEXT NOT NULL PRIMARY KEY, sealed BLOB NOT NULL)")
    }
}

@Dao
interface Store {
    @Query("SELECT * FROM InboxRecord WHERE owner=:owner")
    fun inbox(owner: String): Flow<InboxRecord?>

    @Query("SELECT * FROM InboxRecord WHERE owner=:owner")
    suspend fun readInbox(owner: String): InboxRecord?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun writeInbox(record: InboxRecord)

    @Query("SELECT * FROM Cache WHERE owner=:owner AND (key='home' OR key='{}' OR key=:filter) ORDER BY page")
    fun observe(owner: String, filter: String): Flow<List<Cache>>

    @Query("SELECT * FROM Change WHERE owner=:owner ORDER BY rowid")
    fun queue(owner: String): Flow<List<Change>>

    @Query("SELECT * FROM Change WHERE owner=:owner AND problem IS NULL ORDER BY rowid LIMIT :limit")
    suspend fun waiting(owner: String, limit: Int = -1): List<Change>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun cache(vararg records: Cache)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun enqueue(change: Change)

    @Update
    suspend fun update(change: Change)

    @Delete
    suspend fun remove(change: Change)

    @Query("SELECT json FROM Cache WHERE owner=:owner AND key='home' AND page=0")
    suspend fun home(owner: String): String?

    @Query("SELECT MAX(page) FROM Cache WHERE owner=:owner AND key=:key")
    suspend fun lastPage(owner: String, key: String): Int?

    @Query("DELETE FROM Cache WHERE owner=:owner")
    suspend fun clear(owner: String)
}

@Database(entities = [Cache::class, Change::class, InboxRecord::class], version = 2, exportSchema = false)
abstract class LedgerDatabase : RoomDatabase() {
    abstract fun store(): Store
}

// Use the original Room UUID on every PATCH attempt, including pre-upgrade rows.
// Creates already include their permanent requestId.
internal fun Change.wireBody() = if (target == null) body else
    json(body).apply { addProperty("requestId", id) }.toString()
