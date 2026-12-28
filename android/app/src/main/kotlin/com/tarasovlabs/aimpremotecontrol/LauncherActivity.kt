package com.tarasovlabs.aimpremotecontrol

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * What the launcher's icon opens: it shows nothing and leads to [MainActivity]. That one, started anew, is alone
 * in its task again (singleTask), which would close the settings of a player open over it as the user comes back
 * to the app by its icon. Started by the launcher where the app has a task, this one is not even made: the task
 * comes forward as it is.
 */
class LauncherActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Put over a task that is there, by a start that is not the launcher's own: the task is what was asked for.
        if (isTaskRoot) startActivity(Intent(this, MainActivity::class.java))
        finish()
    }
}
