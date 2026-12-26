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

@Dao
interface Store {
    @Query("SELECT * FROM Cache WHERE owner=:owner AND (key='home' OR key=:filter) ORDER BY page")
    fun observe(owner: String, filter: String): Flow<List<Cache>>

    @Query("SELECT * FROM Change WHERE owner=:owner ORDER BY rowid")
    fun queue(owner: String): Flow<List<Change>>

    @Query("SELECT * FROM Change WHERE owner=:owner AND problem IS NULL ORDER BY rowid")
    suspend fun waiting(owner: String): List<Change>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun cache(vararg records: Cache)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun enqueue(change: Change)

    @Update
    suspend fun update(change: Change)

    @Delete
    suspend fun remove(change: Change)

    @Query("DELETE FROM Cache WHERE owner=:owner")
    suspend fun clear(owner: String)
}

@Database(entities = [Cache::class, Change::class], version = 1, exportSchema = false)
abstract class LedgerDatabase : RoomDatabase() {
    abstract fun store(): Store
}
